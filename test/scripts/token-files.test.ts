import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { storeTokensCommands, writeTokenFiles } from '../../scripts/token-files';

const tokens = { refresh_token: 'dummy-refresh', access_token: 'dummy-access', expires_at: '123' };
let parent: string;

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "token files' test-"));
});
afterEach(() => {
  rmSync(parent, { recursive: true, force: true });
});

describe('writeTokenFiles', () => {
  it('writes one owner-only file per key, holding exactly the value', () => {
    const dir = writeTokenFiles(tokens, parent);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(readdirSync(dir).sort()).toEqual(Object.keys(tokens).sort());
    for (const [key, value] of Object.entries(tokens)) {
      expect(statSync(join(dir, key)).mode & 0o777).toBe(0o600);
      expect(readFileSync(join(dir, key), 'utf8')).toBe(value);
    }
  });
});

describe('writeTokenFiles failing halfway', () => {
  it('leaves nothing behind', () => {
    const broken = { ...tokens, expires_at: undefined as unknown as string };
    expect(() => writeTokenFiles(broken, parent)).toThrow();
    expect(readdirSync(parent)).toEqual([]);
  });
});

describe('storeTokensCommands', () => {
  it('passes files instead of values, then deletes them', () => {
    const dir = writeTokenFiles(tokens, parent);
    const commands = storeTokensCommands(dir);
    expect(commands.join('\n')).not.toContain('dummy-');

    // Run them in a shell where `pnpm` prints its arguments.
    const fakePnpm = 'pnpm() { printf "%s|" "$@"; echo; }';
    const out = execFileSync('sh', ['-c', [fakePnpm, ...commands].join('\n')], {
      encoding: 'utf8',
    });
    expect(out.trim().split('\n')).toEqual(
      ['refresh_token', 'access_token', 'expires_at'].map(
        (key) => `wrangler|kv|key|put|--remote|--binding=TOKENS|${key}|--path|${join(dir, key)}|`,
      ),
    );
    expect(readdirSync(parent)).toEqual([]);
  });
});
