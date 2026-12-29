import type { MiddlewareHandler } from 'hono';
import type { Env } from '../env';

export type GuardInput = {
  secretFromPath: string | undefined;
  expectedSecret: string | undefined;
  clientIp: string | undefined;
  allowedCidrs: string | undefined;
};

export type GuardResult = { ok: true } | { ok: false; reason: GuardDenyReason };

export type GuardDenyReason =
  | 'missing_secret'
  | 'secret_mismatch'
  | 'missing_client_ip'
  | 'no_cidr_configured'
  | 'invalid_cidr_config'
  | 'ip_not_allowed';

/** The address comes first, so that nothing about the secret depends on who is asking. */
export function verifyAccess(input: GuardInput): GuardResult {
  if (!input.clientIp) {
    return { ok: false, reason: 'missing_client_ip' };
  }
  const { clientIp } = input;
  const cidrs = parseCidrList(input.allowedCidrs);
  if (!cidrs) {
    return { ok: false, reason: 'invalid_cidr_config' };
  }
  if (cidrs.length === 0) {
    return { ok: false, reason: 'no_cidr_configured' };
  }
  if (!cidrs.some((cidr) => isIpv4InCidr(clientIp, cidr))) {
    return { ok: false, reason: 'ip_not_allowed' };
  }

  if (!input.expectedSecret || !input.secretFromPath) {
    return { ok: false, reason: 'missing_secret' };
  }
  if (!timingSafeEqual(input.secretFromPath, input.expectedSecret)) {
    return { ok: false, reason: 'secret_mismatch' };
  }

  return { ok: true };
}

export type Cidr = { range: number; bits: number };

/**
 * Parses a comma-separated list. Empty entries are ignored, since they can't widen
 * access. Any malformed entry makes the whole list null, so that a typo denies
 * everyone instead of being guessed at.
 */
export function parseCidrList(raw: string | undefined): Cidr[] | null {
  const cidrs: Cidr[] = [];
  for (const entry of (raw ?? '').split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const cidr = parseCidr(trimmed);
    if (!cidr) return null;
    cidrs.push(cidr);
  }
  return cidrs;
}

export function parseCidr(cidr: string): Cidr | null {
  const [address = '', prefix = '', ...rest] = cidr.split('/');
  if (rest.length > 0 || !/^\d{1,2}$/.test(prefix)) return null;
  const range = ipv4ToInt(address);
  const bits = Number(prefix);
  if (range === null || bits > 32) return null;
  return { range, bits };
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (part.length === 0 || part.length > 3) return null;
    if (!/^\d+$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    result = (result << 8) + n;
  }
  return result >>> 0;
}

export function isIpv4InCidr(ip: string, { range, bits }: Cidr): boolean {
  const ipInt = ipv4ToInt(ip);
  if (ipInt === null) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipInt & mask) === (range & mask);
}

export const guardMiddleware = (): MiddlewareHandler<{ Bindings: Env }> => {
  return async (c, next) => {
    const result = verifyAccess({
      secretFromPath: c.req.param('secret'),
      expectedSecret: c.env.MCP_SHARED_SECRET,
      clientIp: c.req.header('CF-Connecting-IP') ?? undefined,
      allowedCidrs: c.env.ALLOWED_CIDRS,
    });
    if (!result.ok) {
      // The caller gets the same answer whatever the reason.
      console.log(`[guard] denied: ${result.reason}`);
      return c.text('Forbidden', 403);
    }
    await next();
  };
};
