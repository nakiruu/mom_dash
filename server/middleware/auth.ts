import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import type { AppConfig } from '../config.js';

export const ADMIN_COOKIE_NAME = 'momdash_admin';

const SESSION_TOKEN_VERSION = 'admin';
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

export function verifyAdminPin(candidate: string, expected: string): boolean {
  if (typeof candidate !== 'string' || typeof expected !== 'string' || expected.length === 0) {
    return false;
  }
  return timingSafeEqual(sha256(candidate), sha256(expected));
}

export const verifyAdminPassword = verifyAdminPin;

export function signSessionToken(secret: string, ttlMs: number = DEFAULT_SESSION_TTL_MS): string {
  const expiresAt = Date.now() + Math.max(1000, ttlMs);
  const payload = `${SESSION_TOKEN_VERSION}.${expiresAt}`;
  const signature = createHmac('sha256', secret).update(payload, 'utf8').digest('base64url');
  return `${payload}.${signature}`;
}

export function verifySessionToken(token: string | undefined, secret: string): boolean {
  if (typeof token !== 'string' || token === '' || secret === '') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [version, expiresRaw, signature] = parts;
  if (version !== SESSION_TOKEN_VERSION || !expiresRaw || !signature) return false;
  if (!/^\d+$/.test(expiresRaw)) return false;
  const expiresAt = Number(expiresRaw);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;

  const expected = createHmac('sha256', secret).update(`${version}.${expiresRaw}`, 'utf8').digest();
  const provided = Buffer.from(signature, 'base64url');
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

export function isAdminAuthenticated(req: Request, config: AppConfig): boolean {
  const cookies = (req as Request & { cookies?: Record<string, unknown> }).cookies;
  const token = cookies?.[ADMIN_COOKIE_NAME];
  return verifySessionToken(typeof token === 'string' ? token : undefined, config.sessionSecret);
}

export function createRequireAdmin(getConfig: () => AppConfig): RequestHandler {
  return (req, res, next) => {
    if (!isAdminAuthenticated(req, getConfig())) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    next();
  };
}
