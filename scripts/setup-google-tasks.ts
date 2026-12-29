#!/usr/bin/env tsx
/**
 * One-shot Google Tasks OAuth bootstrap CLI.
 *
 *   export GOOGLE_CLIENT_ID=...
 *   export GOOGLE_CLIENT_SECRET=...
 *   pnpm run setup:google-tasks
 *
 * Starts a tiny localhost callback server, walks the user through the
 * Authorization Code + PKCE flow in their system browser, exchanges the
 * code for tokens, writes them to temporary files only you can read, and
 * prints the commands needed to move them into Workers KV.
 *
 * The MCP Worker itself never runs this code path — Claude mobile /
 * claude.ai never sees the Google OAuth screen. This avoids Google's
 * `disallowed_useragent` policy that blocks embedded WebViews, and keeps
 * the Worker side stateless w.r.t. OAuth initiation.
 */

import { exec } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import { z } from 'zod';
import { oauthErrorCode, parseBody } from '../src/lib/external-response';
import { storeTokensCommands, writeTokenFiles } from './token-files';

const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const CALLBACK_HOST = '127.0.0.1';
const CALLBACK_PORT = 8787;
const CALLBACK_PATH = '/google-tasks/callback';

const SCOPES = ['https://www.googleapis.com/auth/tasks'];

const TokenResponse = z.object({
  access_token: z.string(),
  refresh_token: z.string(),
  expires_in: z.number(),
  scope: z.string().optional(),
  token_type: z.string().optional(),
  id_token: z.string().optional(),
});
type TokenResponseT = z.infer<typeof TokenResponse>;

function base64url(buf: Buffer): string {
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function generatePkce(): { verifier: string; challenge: string } {
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

function mask(value: string): string {
  if (value.length <= 12) return '***';
  return `${value.slice(0, 6)}…${value.slice(-4)} (${value.length} chars)`;
}

function openInBrowser(url: string): void {
  const platform = process.platform;
  const cmd =
    platform === 'darwin'
      ? `open '${url}'`
      : platform === 'win32'
        ? `start "" "${url}"`
        : `xdg-open '${url}'`;
  exec(cmd, (err) => {
    if (err) {
      // best effort; user can copy the URL from stdout
    }
  });
}

function waitForCallback(opts: { expectedState: string }): Promise<{ code: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      if (url.pathname !== CALLBACK_PATH) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
        return;
      }

      const error = url.searchParams.get('error');
      if (error) {
        const desc = url.searchParams.get('error_description') ?? '';
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<h1>Google authorization error</h1><pre>${error}\n${desc}</pre>`);
        server.close();
        reject(new Error(`Google OAuth error: ${error} ${desc}`));
        return;
      }

      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      if (!code) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('Missing code');
        return;
      }
      if (state !== opts.expectedState) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('State mismatch');
        server.close();
        reject(new Error('State mismatch — possible CSRF'));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html>
<head><meta charset="utf-8"><title>Authorized</title>
<style>body{font-family:system-ui;max-width:480px;margin:80px auto;padding:0 24px}</style></head>
<body>
<h1>✓ Authorized</h1>
<p>You can close this tab and return to the terminal.</p>
</body>
</html>`);
      server.close();
      resolve({ code });
    });

    server.on('error', reject);
    server.listen(CALLBACK_PORT, CALLBACK_HOST);
  });
}

async function exchangeCode(opts: {
  clientId: string;
  clientSecret: string;
  code: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<TokenResponseT> {
  // Google's Desktop-app flow expects client_id + client_secret in the body.
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: opts.code,
    redirect_uri: opts.redirectUri,
    code_verifier: opts.codeVerifier,
    client_id: opts.clientId,
    client_secret: opts.clientSecret,
  });

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Token exchange failed: HTTP ${res.status} (${oauthErrorCode(text)})`);
  }
  const parsed = parseBody(TokenResponse, text);
  if (!parsed.ok) {
    throw new Error(`Token exchange returned an unexpected payload (${parsed.reason})`);
  }
  return parsed.data;
}

async function main(): Promise<void> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    console.error('Error: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set.');
    console.error('');
    console.error(
      '  1. In Google Cloud console, create an OAuth 2.0 Client of type "Desktop app".',
    );
    console.error('     Enable Google Tasks API in the same project.');
    console.error(
      `     (No redirect URI registration needed — loopback is auto-allowed for Desktop app.`,
    );
    console.error(
      `      The CLI will receive the callback at http://${CALLBACK_HOST}:${CALLBACK_PORT}${CALLBACK_PATH}.)`,
    );
    console.error('  2. Export the values:');
    console.error('     export GOOGLE_CLIENT_ID=...');
    console.error('     export GOOGLE_CLIENT_SECRET=...');
    console.error('  3. Run again: pnpm run setup:google-tasks');
    process.exit(1);
  }

  const state = base64url(randomBytes(16));
  const { verifier, challenge } = generatePkce();
  const redirectUri = `http://${CALLBACK_HOST}:${CALLBACK_PORT}${CALLBACK_PATH}`;

  const authUrl = new URL(GOOGLE_AUTHORIZE_URL);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', SCOPES.join(' '));
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', challenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  // offline = return a refresh_token; prompt=consent forces it every time even
  // after prior consent (some accounts won't return a new refresh_token otherwise).
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');

  console.log('');
  console.log('Google Tasks OAuth bootstrap');
  console.log('────────────────────────────');
  console.log('');
  console.log('Callback URL (loopback — auto-allowed for Desktop app, no registration needed):');
  console.log(`  ${redirectUri}`);
  console.log('');
  console.log('Opening authorization URL in your default browser…');
  console.log('(If it does not open automatically, copy-paste this URL:)');
  console.log('');
  console.log(`  ${authUrl.toString()}`);
  console.log('');
  console.log(`Waiting for callback on ${CALLBACK_HOST}:${CALLBACK_PORT}${CALLBACK_PATH} …`);
  console.log('');

  openInBrowser(authUrl.toString());

  const { code } = await waitForCallback({ expectedState: state });

  const tokens = await exchangeCode({
    clientId,
    clientSecret,
    code,
    codeVerifier: verifier,
    redirectUri,
  });

  const expiresAt = Math.floor(Date.now() / 1000) + tokens.expires_in;

  const tokenDir = writeTokenFiles({
    refresh_token: tokens.refresh_token,
    access_token: tokens.access_token,
    expires_at: String(expiresAt),
  });

  console.log('✓ Got tokens');
  console.log('');
  console.log(`  scope:         ${tokens.scope ?? '(not returned)'}`);
  console.log(`  token_type:    ${tokens.token_type ?? '(not returned)'}`);
  console.log(`  access_token:  ${mask(tokens.access_token)}`);
  console.log(`  refresh_token: ${mask(tokens.refresh_token)}`);
  console.log(`  expires_in:    ${tokens.expires_in}s (unix epoch: ${expiresAt})`);
  console.log('');
  console.log('Next: store these on Cloudflare Workers.');
  console.log('──────────────────────────────────────────');
  console.log('');
  console.log('1) One-time KV namespace creation (if not yet done):');
  console.log('   pnpm wrangler kv namespace create google-tasks-mcp-TOKENS');
  console.log('   # paste the returned id into wrangler.toml (copy from wrangler.toml.example)');
  console.log('');
  console.log('2) Secrets (always remote — no --local/--remote flag needed):');
  console.log('   pnpm wrangler secret put GOOGLE_CLIENT_ID');
  console.log(`     ↳ value: ${clientId}`);
  console.log('   pnpm wrangler secret put GOOGLE_CLIENT_SECRET');
  console.log('     ↳ value: <your Google OAuth client secret>');
  console.log('   pnpm wrangler secret put MCP_SHARED_SECRET');
  console.log('     ↳ value: $(openssl rand -hex 32)');
  console.log('');
  console.log('3) Google Tasks tokens into the TOKENS KV namespace (--remote is mandatory');
  console.log('   on wrangler v4 — the default is --local, a local simulator):');
  for (const command of storeTokensCommands(tokenDir)) console.log(`   ${command}`);
  console.log(
    '   The last command deletes the temporary files that hold the tokens. Run it once the',
  );
  console.log('   others have succeeded, or if you decide not to store the tokens.');
  console.log('');
  console.log('4) Deploy: pnpm run deploy');
  console.log('');
  console.log('5) Register the URL in Claude.ai → Settings → Custom Connectors:');
  console.log('   https://<your-worker-host>/mcp/<MCP_SHARED_SECRET>');
  console.log('');
}

main().catch((err) => {
  console.error('Setup failed:', err);
  process.exit(1);
});
