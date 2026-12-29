import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ipv4ToInt,
  isIpv4InCidr,
  parseCidr,
  parseCidrList,
  timingSafeEqual,
  verifyAccess,
} from '../../src/auth/guard';
import app from '../../src/index';
import { createMockEnv } from '../helpers/mock-env';

function inCidr(ip: string, cidr: string): boolean {
  const parsed = parseCidr(cidr);
  if (!parsed) throw new Error(`not a CIDR: ${cidr}`);
  return isIpv4InCidr(ip, parsed);
}

describe('ipv4ToInt', () => {
  it('converts known IPv4 addresses', () => {
    expect(ipv4ToInt('0.0.0.0')).toBe(0);
    expect(ipv4ToInt('255.255.255.255')).toBe(0xffffffff);
    expect(ipv4ToInt('160.79.104.0')).toBe(0xa04f6800);
    expect(ipv4ToInt('160.79.111.255')).toBe(0xa04f6fff);
    expect(ipv4ToInt('1.2.3.4')).toBe(0x01020304);
  });

  it('rejects malformed addresses', () => {
    expect(ipv4ToInt('')).toBeNull();
    expect(ipv4ToInt('1.2.3')).toBeNull();
    expect(ipv4ToInt('1.2.3.4.5')).toBeNull();
    expect(ipv4ToInt('256.0.0.0')).toBeNull();
    expect(ipv4ToInt('-1.0.0.0')).toBeNull();
    expect(ipv4ToInt('a.b.c.d')).toBeNull();
    expect(ipv4ToInt('1.2.3.04')).toBe(0x01020304);
    expect(ipv4ToInt('1.2.3.')).toBeNull();
    expect(ipv4ToInt('2001:db8::1')).toBeNull();
  });
});

describe('isIpv4InCidr', () => {
  it('matches addresses inside the Anthropic CIDR', () => {
    expect(inCidr('160.79.104.0', '160.79.104.0/21')).toBe(true);
    expect(inCidr('160.79.105.42', '160.79.104.0/21')).toBe(true);
    expect(inCidr('160.79.111.255', '160.79.104.0/21')).toBe(true);
  });

  it('rejects addresses outside the Anthropic CIDR', () => {
    expect(inCidr('160.79.103.255', '160.79.104.0/21')).toBe(false);
    expect(inCidr('160.79.112.0', '160.79.104.0/21')).toBe(false);
    expect(inCidr('1.2.3.4', '160.79.104.0/21')).toBe(false);
  });

  it('handles /32 and /0', () => {
    expect(inCidr('1.2.3.4', '1.2.3.4/32')).toBe(true);
    expect(inCidr('1.2.3.5', '1.2.3.4/32')).toBe(false);
    expect(inCidr('8.8.8.8', '0.0.0.0/0')).toBe(true);
    expect(inCidr('255.255.255.255', '0.0.0.0/0')).toBe(true);
  });

  it('rejects a client address that is not IPv4', () => {
    expect(inCidr('2001:db8::1', '0.0.0.0/0')).toBe(false);
  });
});

const MALFORMED_CIDRS = [
  '160.79.104.0/',
  '160.79.104.0/ ',
  '160.79.104.0/ 21',
  '160.79.104.0',
  '160.79.104.0/33',
  '160.79.104.0/-1',
  '160.79.104.0/+8',
  '160.79.104.0/021',
  '160.79.104.0/0x8',
  '160.79.104.0/1e1',
  '160.79.104.0/8.0',
  '160.79.104.0/21/0',
  '160.79.104/21',
  '256.0.0.0/8',
  '/0',
  '/',
  '2001:db8::/32',
];

describe('parseCidr', () => {
  it.each(MALFORMED_CIDRS)('rejects %j', (cidr) => {
    expect(parseCidr(cidr)).toBeNull();
  });
});

describe('parseCidrList', () => {
  const anthropic = { range: 0xa04f6800, bits: 21 };
  const ten = { range: 0x0a000000, bits: 8 };

  it('splits comma-separated values and trims whitespace', () => {
    expect(parseCidrList('160.79.104.0/21')).toEqual([anthropic]);
    expect(parseCidrList(' 160.79.104.0/21 , 10.0.0.0/8 ')).toEqual([anthropic, ten]);
  });

  it('ignores empty entries, which cannot widen access', () => {
    expect(parseCidrList('160.79.104.0/21,')).toEqual([anthropic]);
    expect(parseCidrList(',160.79.104.0/21, ,10.0.0.0/8')).toEqual([anthropic, ten]);
    for (const raw of ['', ' ', ',', undefined]) expect(parseCidrList(raw)).toEqual([]);
  });

  it.each(MALFORMED_CIDRS)('rejects the whole list when it contains %j', (cidr) => {
    expect(parseCidrList(`160.79.104.0/21,${cidr}`)).toBeNull();
  });
});

describe('timingSafeEqual', () => {
  it('returns true for equal strings', () => {
    expect(timingSafeEqual('', '')).toBe(true);
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
  });

  it('returns false for different strings', () => {
    expect(timingSafeEqual('abc', 'abd')).toBe(false);
    expect(timingSafeEqual('abc', 'ab')).toBe(false);
    expect(timingSafeEqual('', 'a')).toBe(false);
  });
});

describe('verifyAccess', () => {
  const anthropicCidr = '160.79.104.0/21';
  const secret = 'correct-horse-battery-staple';

  it('accepts a request with matching secret and allowed IP', () => {
    expect(
      verifyAccess({
        secretFromPath: secret,
        expectedSecret: secret,
        clientIp: '160.79.105.42',
        allowedCidrs: anthropicCidr,
      }),
    ).toEqual({ ok: true });
  });

  it('rejects when expectedSecret is not configured', () => {
    expect(
      verifyAccess({
        secretFromPath: secret,
        expectedSecret: undefined,
        clientIp: '160.79.105.42',
        allowedCidrs: anthropicCidr,
      }),
    ).toEqual({ ok: false, reason: 'missing_secret' });
  });

  it('rejects when secretFromPath is missing', () => {
    expect(
      verifyAccess({
        secretFromPath: undefined,
        expectedSecret: secret,
        clientIp: '160.79.105.42',
        allowedCidrs: anthropicCidr,
      }),
    ).toEqual({ ok: false, reason: 'missing_secret' });
  });

  it('rejects on secret mismatch (constant time)', () => {
    expect(
      verifyAccess({
        secretFromPath: 'wrong',
        expectedSecret: secret,
        clientIp: '160.79.105.42',
        allowedCidrs: anthropicCidr,
      }),
    ).toEqual({ ok: false, reason: 'secret_mismatch' });
  });

  it('rejects when CF-Connecting-IP is missing even with correct secret', () => {
    expect(
      verifyAccess({
        secretFromPath: secret,
        expectedSecret: secret,
        clientIp: undefined,
        allowedCidrs: anthropicCidr,
      }),
    ).toEqual({ ok: false, reason: 'missing_client_ip' });
  });

  it('rejects when ALLOWED_CIDRS is empty/unset', () => {
    expect(
      verifyAccess({
        secretFromPath: secret,
        expectedSecret: secret,
        clientIp: '160.79.105.42',
        allowedCidrs: '',
      }),
    ).toEqual({ ok: false, reason: 'no_cidr_configured' });
  });

  it('rejects IP outside the allowed CIDR', () => {
    expect(
      verifyAccess({
        secretFromPath: secret,
        expectedSecret: secret,
        clientIp: '1.2.3.4',
        allowedCidrs: anthropicCidr,
      }),
    ).toEqual({ ok: false, reason: 'ip_not_allowed' });
  });

  it('rejects everyone, allowed addresses included, when any CIDR is malformed', () => {
    for (const clientIp of ['160.79.105.42', '8.8.8.8']) {
      expect(
        verifyAccess({
          secretFromPath: secret,
          expectedSecret: secret,
          clientIp,
          allowedCidrs: `${anthropicCidr},153.61.208.0/`,
        }),
      ).toEqual({ ok: false, reason: 'invalid_cidr_config' });
    }
  });

  it('checks the address before the secret', () => {
    expect(
      verifyAccess({
        secretFromPath: 'wrong',
        expectedSecret: secret,
        clientIp: '1.2.3.4',
        allowedCidrs: anthropicCidr,
      }),
    ).toEqual({ ok: false, reason: 'ip_not_allowed' });
  });

  it('accepts both connector ranges with the ALLOWED_CIDRS of wrangler.toml.example', () => {
    const template = readFileSync(new URL('../../wrangler.toml.example', import.meta.url), 'utf8');
    const allowedCidrs = template.match(/^ALLOWED_CIDRS = "(.*)"$/m)?.[1];
    const verify = (clientIp: string) =>
      verifyAccess({ secretFromPath: 's', expectedSecret: 's', clientIp, allowedCidrs }).ok;
    // Connectors: 160.79.104.0/21 and 153.61.216.0/21
    for (const ip of ['160.79.104.0', '160.79.111.255', '153.61.216.0', '153.61.223.255']) {
      expect(verify(ip)).toBe(true);
    }
    expect(verify('153.61.207.255')).toBe(false);
    expect(verify('153.61.224.0')).toBe(false);
  });

  it('accepts IP matching any of the configured CIDRs', () => {
    expect(
      verifyAccess({
        secretFromPath: secret,
        expectedSecret: secret,
        clientIp: '10.20.30.40',
        allowedCidrs: `${anthropicCidr}, 10.0.0.0/8`,
      }),
    ).toEqual({ ok: true });
  });
});

describe('POST /mcp/:secret', () => {
  const allowedIp = '160.79.104.1';
  const env = createMockEnv();
  const log = vi.fn();

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(log);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    log.mockReset();
  });

  const post = (secret: string, ip?: string, bindings = env) =>
    app.request(
      `/mcp/${secret}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(ip ? { 'CF-Connecting-IP': ip } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      },
      bindings,
    );

  it('answers every denial with the same response', async () => {
    const denials = [
      post('wrong', allowedIp),
      post('wrong', '1.2.3.4'),
      post(env.MCP_SHARED_SECRET, '1.2.3.4'),
      post(env.MCP_SHARED_SECRET),
      post(env.MCP_SHARED_SECRET, allowedIp, createMockEnv({}, { ALLOWED_CIDRS: '1.2.3.4/' })),
      post(env.MCP_SHARED_SECRET, allowedIp, createMockEnv({}, { MCP_SHARED_SECRET: '' })),
    ];
    for (const res of await Promise.all(denials)) {
      expect(res.status).toBe(403);
      expect(await res.text()).toBe('Forbidden');
      expect(res.headers.get('content-type')).toBe('text/plain; charset=UTF-8');
    }
  });

  it('logs the reason without the secret', async () => {
    await post('wrong', allowedIp);
    expect(log.mock.calls).toEqual([['[guard] denied: secret_mismatch']]);
  });

  it('lets a request with the secret and an allowed address through', async () => {
    const res = await post(env.MCP_SHARED_SECRET, allowedIp);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('list_tasklists');
  });
});
