import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export interface SessionPayload {
  sub: string;
  email: string;
  name: string;
  role: 'photographer';
  exp: number;
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function fromB64url(input: string): string {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  return Buffer.from(input.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64').toString('utf8');
}

export function signToken(payload: Omit<SessionPayload, 'exp'>, secret: string, ttlSec = 7 * 24 * 3600): string {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const fullPayload: SessionPayload = { ...payload, exp: Math.floor(Date.now() / 1000) + ttlSec };
  const body = b64url(JSON.stringify(fullPayload));
  const sig = b64url(crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest());
  return `${header}.${body}.${sig}`;
}

export function verifyToken(token: string, secret: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = b64url(crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest());
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(fromB64url(body)) as SessionPayload;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export const SESSION_COOKIE = 'celebrare_session';

export interface AuthedRequest extends Request {
  photographer?: SessionPayload;
}

export function requirePhotographer(secret: string) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const bearer = req.header('authorization')?.startsWith('Bearer ')
      ? req.header('authorization')!.slice(7).trim()
      : '';
    const cookieToken = req.cookies?.[SESSION_COOKIE] ?? '';
    const token = bearer || cookieToken;
    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const payload = verifyToken(token, secret);
    if (!payload) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }
    req.photographer = payload;
    next();
  };
}

