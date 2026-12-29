import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { storeTokensCommand, writeTokenFiles } from '../../scripts/token-files';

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

describe('storeTokensCommand', () => {
  // Runs the command in a shell where `pnpm` prints its arguments and then exits with `status`.
  const run = (command: string, status: number) =>
    spawnSync('sh', ['-c', `pnpm() { printf '%s|' "$@"; echo; return ${status}; }\n${command}`], {
      encoding: 'utf8',
    }).stdout;

  it('passes files instead of values, then deletes them', () => {
    const dir = writeTokenFiles(tokens, parent);
    const command = storeTokensCommand(dir);
    expect(command).not.toContain('dummy-');
    expect(run(command, 0).trim().split('\n')).toEqual(
      ['refresh_token', 'access_token', 'expires_at'].map(
        (key) => `wrangler|kv|key|put|--remote|--binding=TOKENS|${key}|--path|${join(dir, key)}|`,
      ),
    );
    expect(readdirSync(parent)).toEqual([]);
  });

  it('keeps the files when storing fails, so that it can be run again', () => {
    const dir = writeTokenFiles(tokens, parent);
    run(storeTokensCommand(dir), 1);
    expect(readdirSync(dir)).toHaveLength(3);
  });
});
