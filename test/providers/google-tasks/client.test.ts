import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleApiError, toolErrorResult } from '../../../src/lib/errors';
import { GoogleTasksClient } from '../../../src/providers/google-tasks/client';
import { TaskListSchema } from '../../../src/providers/google-tasks/types';
import { createMockEnv } from '../../helpers/mock-env';

const log = vi.fn();

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(log);
});
afterEach(() => {
  log.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function errorText(body: string, status: number): Promise<string> {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body, { status })),
  );
  const client = new GoogleTasksClient(
    createMockEnv({
      access_token: 'token',
      refresh_token: 'refresh',
      expires_at: String(Math.floor(Date.now() / 1000) + 3600),
    }),
  );
  const err = await client
    .requestJson(TaskListSchema, { path: '/users/@me/lists/x' })
    .catch((e: unknown) => e);
  expect(err).toBeInstanceOf(GoogleApiError);
  return toolErrorResult(err).content[0]?.text ?? '';
}

describe('GoogleTasksClient errors', () => {
  it.each([
    ['not JSON', 'private-text', 200, 'not valid JSON'],
    ['an unexpected shape', '{"id":"private-text","title":5}', 200, 'title'],
    ['an unexpected literal', '{"kind":"private-text"}', 200, 'kind'],
    ['an unrecognized error body', '<html>private-text</html>', 502, '502'],
  ])('leaves the body out for %s', async (_name, body, status, expected) => {
    const text = await errorText(body, status);
    expect(text).toContain(expected);
    expect(text).not.toContain('private');
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
  });

  it("keeps Google's error message and the hint that depends on it", async () => {
    const body = JSON.stringify({
      error: { code: 400, message: 'Cannot move a recurring task.', details: ['private-text'] },
    });
    const text = await errorText(body, 400);
    expect(text).toContain('Cannot move a recurring task.');
    expect(text).toContain('Hint: recurring');
    expect(text).not.toContain('private');
  });
});
