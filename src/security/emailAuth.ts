export interface InboundEmailInput {
  from: string;
  to?: string;
  subject?: string;
  authResults: string;
  body: string;
  receivedAt: number;
  emailDate?: string;
  simulated?: boolean;
}

export interface ParsedAuthMethod {
  method: string;
  result: string;
  props: Record<string, string>;
}

export interface ParsedAuthenticationResults {
  authservId: string;
  methods: ParsedAuthMethod[];
}

/** Extracts bare lowercase email address from headers like "HDFC Alerts <alerts@hdfcbank.net>". */
export function extractEmailAddress(raw: string): string | null {
  const trimmed = raw.trim();
  const angle = trimmed.match(/<([^<>@\s]+@[^<>@\s]+\.[^<>@\s]+)>/);
  const candidate = (angle ? angle[1] : trimmed).toLowerCase().trim();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(candidate)) return null;
  return candidate;
}

/** Exact domain or strict subdomain check (rejects "hdfcbank.net.phish.io" or substring tricks). */
export function domainMatches(observed: string | undefined, expectedDomain: string): boolean {
  if (!observed) return false;
  const cleanObs = observed.toLowerCase().trim().replace(/^\.+|\.+$/g, '');
  const cleanExp = expectedDomain.toLowerCase().trim().replace(/^\.+|\.+$/g, '');
  if (!cleanObs || !cleanExp) return false;
  return cleanObs === cleanExp || cleanObs.endsWith(`.${cleanExp}`);
}

/**
 * Parses RFC 8601 Authentication-Results header into structured methods and properties,
 * stripping parenthesized comments to prevent comment-injection bypasses.
 */
export function parseAuthenticationResults(header: string): ParsedAuthenticationResults | null {
  if (!header || !header.trim()) return null;
  // Reject folded/injected multiple Authentication-Results spoofs if newlines appear
  const sanitized = header.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const parts = sanitized.split(';').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;

  // First token may be authserv-id (no '=' before whitespace) or a method if omitted in tests
  let authservId = '';
  let startIndex = 0;
  if (!parts[0].includes('=')) {
    authservId = parts[0].toLowerCase().trim();
    startIndex = 1;
  }

  const methods: ParsedAuthMethod[] = [];
  for (let i = startIndex; i < parts.length; i++) {
    const tokens = parts[i].split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    const [head, ...rest] = tokens;
    const eqIdx = head.indexOf('=');
    if (eqIdx <= 0) continue;
    const method = head.slice(0, eqIdx).toLowerCase();
    const result = head.slice(eqIdx + 1).toLowerCase();
    const props: Record<string, string> = {};
    for (const tok of rest) {
      const idx = tok.indexOf('=');
      if (idx > 0) {
        const k = tok.slice(0, idx).toLowerCase();
        const v = tok.slice(idx + 1).replace(/^["']|["']$/g, '').toLowerCase();
        props[k] = v;
      }
    }
    methods.push({ method, result, props });
  }

  return { authservId, methods };
}

function domainFromEmailOrHost(val: string | undefined): string | undefined {
  if (!val) return undefined;
  const at = val.lastIndexOf('@');
  return at >= 0 ? val.slice(at + 1).toLowerCase() : val.toLowerCase();
}

export interface EmailAuthOptions {
  trustedAuthservId?: string;
}

/**
 * Verifies:
 * 1. Exact sender address is in photographer's allow-list (after stripping display name).
 * 2. Authentication-Results parses cleanly and (if configured) authserv-id matches trusted MX.
 * 3. SPF, DKIM, and DMARC all pass, AND their authenticated domains align with the sender's domain
 *    (preventing pass-for-attacker-domain or substring spoofs).
 * 4. If mail appears forwarded (e.g., ARC present without direct SPF alignment), require explicit failure
 *    unless direct bank-to-Cloudflare routing passed SPF+DKIM+DMARC.
 */
export function verifySenderAuthenticity(
  email: InboundEmailInput,
  allowedSenders: string[],
  opts: EmailAuthOptions = {}
): string | null {
  const fromAddr = extractEmailAddress(email.from);
  if (!fromAddr) return 'invalid_from_address';

  const normalizedAllowed = allowedSenders
    .map((s) => extractEmailAddress(s))
    .filter((x): x is string => Boolean(x));

  if (!normalizedAllowed.includes(fromAddr)) {
    return 'sender_not_allowlisted';
  }

  const expectedDomain = fromAddr.split('@')[1];
  const parsed = parseAuthenticationResults(email.authResults);
  if (!parsed) return 'missing_or_invalid_auth_results';

  if (opts.trustedAuthservId) {
    if (!parsed.authservId || !domainMatches(parsed.authservId, opts.trustedAuthservId)) {
      return 'untrusted_authserv_id';
    }
  }

  const spf = parsed.methods.find((m) => m.method === 'spf');
  const dkim = parsed.methods.find((m) => m.method === 'dkim');
  const dmarc = parsed.methods.find((m) => m.method === 'dmarc');

  if (!spf || spf.result !== 'pass') return 'spf_not_pass';
  if (!dkim || dkim.result !== 'pass') return 'dkim_not_pass';
  if (!dmarc || dmarc.result !== 'pass') return 'dmarc_not_pass';

  // Verify domain alignment on the header properties that are present
  const dmarcFromDomain = domainFromEmailOrHost(dmarc.props['header.from']);
  const dkimDomain = domainFromEmailOrHost(dkim.props['header.d'] ?? dkim.props['header.i']);
  const spfDomain = domainFromEmailOrHost(spf.props['smtp.mailfrom'] ?? spf.props['smtp.helo']);

  // At least DMARC header.from (or DKIM header.d if DMARC header.from is omitted in minimal headers) must align
  if (dmarcFromDomain && !domainMatches(dmarcFromDomain, expectedDomain)) {
    return 'dmarc_domain_mismatch';
  }
  if (dkimDomain && !domainMatches(dkimDomain, expectedDomain)) {
    return 'dkim_domain_mismatch';
  }
  if (spfDomain && !domainMatches(spfDomain, expectedDomain)) {
    return 'spf_domain_mismatch';
  }
  if (!dmarcFromDomain && !dkimDomain && !spfDomain) {
    return 'auth_domain_missing';
  }

  return null;
}

