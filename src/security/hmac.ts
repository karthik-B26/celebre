import crypto from 'node:crypto';

export function signInboundPayload(rawBody: string | Buffer, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

export function verifyInboundSignature(
  rawBody: Buffer,
  signatureHex: string | undefined,
  secret: string,
  timestampHeader?: string
): { ok: boolean; reason?: string } {
  if (!signatureHex) return { ok: false, reason: 'missing_signature' };

  if (timestampHeader) {
    const ts = Number(timestampHeader);
    if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 5 * 60_000) {
      return { ok: false, reason: 'stale_or_invalid_timestamp' };
    }
  }

  const sig = Buffer.from(signatureHex.trim(), 'hex');
  // Support signing either raw body or `${ts}.${rawBody}` if timestampHeader is provided
  const macRaw = crypto.createHmac('sha256', secret).update(rawBody).digest();
  if (sig.length === macRaw.length && crypto.timingSafeEqual(sig, macRaw)) {
    return { ok: true };
  }
  if (timestampHeader) {
    const macWithTs = crypto
      .createHmac('sha256', secret)
      .update(`${timestampHeader}.${rawBody.toString('utf8')}`)
      .digest();
    if (sig.length === macWithTs.length && crypto.timingSafeEqual(sig, macWithTs)) {
      return { ok: true };
    }
  }

  return { ok: false, reason: 'invalid_signature' };
}

