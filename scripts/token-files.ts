import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TOKEN_KEYS = ['refresh_token', 'access_token', 'expires_at'] as const;

export type TokenValues = Record<(typeof TOKEN_KEYS)[number], string>;

/** Writes each value to its own owner-only file in a new directory, and returns the directory. */
export function writeTokenFiles(values: TokenValues, parent = tmpdir()): string {
  const dir = mkdtempSync(join(parent, 'google-tasks-mcp-')); // created with mode 0700
  try {
    for (const key of TOKEN_KEYS) {
      writeFileSync(join(dir, key), values[key], { mode: 0o600, flag: 'wx' });
    }
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
  return dir;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/**
 * Commands that store the files in KV and then delete them, one per line so that
 * they work in PowerShell too. The tokens themselves stay out of the arguments,
 * which other processes and the shell history can see.
 */
export function storeTokensCommands(dir: string): string[] {
  return [
    ...TOKEN_KEYS.map(
      (key) =>
        `pnpm wrangler kv key put --remote --binding=TOKENS ${key} --path ${shellQuote(join(dir, key))}`,
    ),
    `rm -r ${shellQuote(dir)}`,
  ];
}
