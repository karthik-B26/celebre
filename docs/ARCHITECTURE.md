# Celebrare — Architecture, Schema & Design Decisions

## 1. High-Level Architecture

Celebrare eliminates payment gateway fees (Razorpay/PhonePe) by letting guests pay photographers **directly via UPI** while automating verification through **bank transaction alert emails** routed via **Cloudflare Email Workers**.

```mermaid
flowchart LR
    Guest["Guest Browser (React + Socket.IO)"] -->|1. Select photos & checkout| API["Celebrare API (Express + Mongoose)"]
    API -->|2. Assign unique ₹0.01-₹0.99 suffix + QR| Guest
    API -->|3. Schedule 5-min expiry| BullMQ["BullMQ + Redis Worker"]
    Guest -->|4. Pay via UPI App| Bank["Photographer's Bank (HDFC/SBI/ICICI/Axis/Kotak)"]
    Bank -->|5. Transaction Credit Email| CF["Cloudflare Email Routing + Worker"]
    CF -->|6. HMAC-SHA256 + Authentication-Results| API
    API -->|7. Atomic UTR insert + findOneAndUpdate| Mongo[(MongoDB)]
    API -->|8. Real-time unlock push| Guest
    Guest -->|9. Fetch signed 5-min URL| R2["Cloudflare R2 / Signed Local Storage"]
```

---

## 2. MongoDB Schema & Concurrency Guarantees

### Collections & Critical Indexes

1. **`photographers`**: `email` (unique), `passwordHash` (`scrypt`), `upiId` (unique), `bankName`, `bankSenders[]`, `inboundAlias` (unique).
2. **`events`**: `photographerId` (indexed), `slug` (unique), `title`, `date`, `location`, `defaultPricePaise`.
3. **`photos`**: `eventId` (indexed), `photographerId` (indexed), `pricePaise`, `storageKey` (protected original), `previewKey` (watermarked JPEG).
4. **`payrequests`**: `photographerId`, `eventId`, `guestId`, `photoIds[]`, `basePaise`, `amountPaise`, `createdAt`, `expiresAt`, `status` (`pending | paid | expired | review | rejected`), `utr` (**unique sparse index**).
   - Compound index: `{ photographerId: 1, status: 1, amountPaise: 1 }`
5. **`transactions`**: `utr` (**unique index**), `photographerId`, `amountPaise`, `vpa`, `paidAt`, `receivedAt`, `outcome`, `reason`, `requestId`, `bankFormat`.
6. **`inboundemaillogs`**: Stores every inbound email header check (`from`, `to`, `authResults`, parsed fields, `outcome`, `reason`) for security auditing.
7. **`auditlogs`**: Immutable trail of photographer logins, event/photo creation, payment matches, expiry transitions, and admin manual approve/reject decisions.

### Atomic Concurrency Control
Under concurrent HTTP/webhook traffic:
- **Exactly-once UTR ingestion**: `Transaction.create({ utr, ... })` relies on MongoDB's unique index on `utr`. If 20 webhook deliveries arrive simultaneously for the same UTR, 1 succeeds and 19 hit error code `11000` (`duplicate`), returning immediately without touching any `PayRequest`.
- **Exactly-once Request Claim**: Claiming a request executes:
  ```ts
  PayRequest.findOneAndUpdate(
    { _id: target._id, status: { $in: ['pending', 'expired'] }, utr: { $exists: false } },
    { $set: { status: 'paid', utr: parsed.utr } },
    { new: true }
  )
  ```
  Combined with the sparse unique index on `payrequests.utr`, two concurrent requests can never share a UTR, and two concurrent UTRs can never double-claim the same request.

---

## 3. Trust & Email Security Model

1. **Webhook Integrity (`src/security/hmac.ts`)**: Cloudflare's Email Worker signs `${timestamp}.${rawBody}` using `HMAC-SHA256` (`INBOUND_SECRET`) and checks timestamp freshness (±5 minutes) to block spoofing and replay attacks.
2. **Sender & RFC 8601 `Authentication-Results` Verification (`src/security/emailAuth.ts`)**:
   - Strips display-name wrappers (`Alerts <evil@attacker.com>`) before matching the photographer's `bankSenders` allow-list.
   - Parses `Authentication-Results`, strips parenthesized comments `(spf=pass)` so comment-injection attacks fail, and optionally checks `authserv-id === TRUSTED_AUTHSERV_ID` (`mx.cloudflare.net`).
   - Enforces `spf=pass`, `dkim=pass`, AND `dmarc=pass`, and verifies **strict domain/subdomain alignment** (`domainMatches`) on `dmarc header.from`, `dkim header.d`, and `spf smtp.mailfrom` — blocking `hdfcbank.net.phish.io` lookalikes.
   - **Spoofed emails are rejected BEFORE touching `transactions`**, ensuring an attacker cannot burn a legitimate UTR in advance.
3. **Forwarded Mail Caveat**:
   - Auto-forwarding from a photographer's personal Gmail/Outlook often breaks SPF (`smtp.mailfrom` changes to the forwarder) and rewrites `From:` unless ARC (`arc=pass`) is verified and `Authentication-Results` is preserved from the original hop.
   - Therefore, Celebrare assigns each photographer a dedicated **Cloudflare Email Routing alias** (`<studio>@inbound.celebrare.in`) to register directly with their bank or receive untouched bank alerts.

---

## 4. Time Window & Edge Cases

- **5-Minute Window**: Judged by the **bank's transaction timestamp (`paidAt`)**, not when the email arrives. If a guest pays at `T+4:50` and the bank email arrives at `T+6:10`, it is honored (`late_email_on_time_payment`).
- **Paid After Expiry (`> 5 min`)**: Routed to `review` (`paid_after_expiry`). Photos stay locked (`402 Payment Required`). An admin inspects the UTR and clicks **Approve & Unlock** or **Reject / Refund** in the Admin Console.
- **Ambiguous Matches**: If two live requests ever share `(photographerId, amountPaise)`, both are flagged `review` (`ambiguous_multiple_requests`) and nothing unlocks automatically.

---

## 5. Known Design Trade-Off: The ₹0.01–₹0.99 Paise Suffix

To match bank credit emails to individual guests without a payment gateway:
- Celebrare adds a unique **₹0.01 to ₹0.99** suffix to the base price among a photographer's currently live (`pending`) requests.
- **Pros**:
  - Works with **every Indian bank and UPI app** (GPay, PhonePe, Paytm, BHIM) even when the bank's alert email strips the UPI transaction note (`tn=`) or payer-side reference.
  - Zero gateway fees and instant onboarding with any personal or business UPI ID.
- **Cons / Constraints**:
  - Changes the guest's payable price by up to **₹0.99** (clearly disclosed at checkout as a verification suffix).
  - Limits a single photographer to **99 concurrent unpaid requests** at the exact same base price within a 5-minute window (different base prices or different photographers have independent 99-slot pools).
- **Future Evolution**: Photographers using a **Current Account / Merchant VPA** whose bank includes the UPI `tr` (transaction reference) field verbatim in credit emails can switch to matching by `tr` at ₹0.00 price difference.

---

## 6. Extending to More Banks & Photographers

### Adding a New Bank Parser
1. Create `src/parsers/<bank>.ts` implementing `BankParser`:
   ```ts
   export const yesBankParser: BankParser = {
     name: 'YESBANK',
     canHandle(from, body) { return /yesbank\.in/i.test(from); },
     parse(body, ctx) { /* extract amountPaise, utr (12 digits), paidAt, optional recipient vpa */ }
   };
   ```
2. Register it in `PARSERS` inside `src/parsers/index.ts`.
3. Add sample fixtures to `test/engine.test.ts` and add the bank's default sender domain in `src/routes/auth.ts` (`BANK_DEFAULT_SENDERS`).

### Handling Banks That Omit Recipient VPA in Alert Emails
Many real banks (HDFC InstaAlert, ICICI, Kotak) print `"credited to account **1234 by VPA <payer>"` without printing the photographer's payee VPA. Celebrare's `resolvePhotographerForEmail` automatically falls back to the photographer's unique Cloudflare `inboundAlias` (`To:` header), ensuring accurate multi-photographer isolation even without the payee VPA in the body.

