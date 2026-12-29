import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TOKEN_KEYS = ['refresh_token', 'access_token', 'expires_at'] as const;

export type TokenValues = Record<(typeof TOKEN_KEYS)[number], string>;

/** Writes each value to its own owner-only file in a new directory, and returns the directory. */
export function writeTokenFiles(values: TokenValues, parent = tmpdir()): string {
  const dir = mkdtempSync(join(parent, 'google-tasks-mcp-')); // created with mode 0700
  for (const key of TOKEN_KEYS) {
    writeFileSync(join(dir, key), values[key], { mode: 0o600, flag: 'wx' });
  }
  return dir;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/**
 * A shell command that stores the files in KV and, once all are stored, deletes them.
 * The tokens themselves stay out of the arguments, which other processes and the
 * shell history can see.
 */
export function storeTokensCommand(dir: string): string {
  return [
    ...TOKEN_KEYS.map(
      (key) =>
        `pnpm wrangler kv key put --remote --binding=TOKENS ${key} --path ${shellQuote(join(dir, key))}`,
    ),
    `rm -r ${shellQuote(dir)}`,
  ].join(' && \\\n  ');
}
