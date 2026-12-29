import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildServer } from '../../src/server';
import { createMockEnv } from '../helpers/mock-env';

const fetchMock = vi.fn<typeof fetch>();
let client: Client;

function task(id: string, status: 'needsAction' | 'completed') {
  return { id, title: id, status, updated: '2026-05-01T00:00:00.000Z' };
}

function respondWith(...bodies: unknown[]) {
  for (const body of bodies) {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status: 200 }));
  }
}

function requestUrl(call: number): URL {
  return new URL(String(fetchMock.mock.calls[call]?.[0]));
}

function requestBody(call: number): unknown {
  return JSON.parse(String(fetchMock.mock.calls[call]?.[1]?.body));
}

beforeEach(async () => {
  vi.stubGlobal('fetch', fetchMock);
  const env = createMockEnv({
    access_token: 'token',
    refresh_token: 'refresh',
    expires_at: String(Math.floor(Date.now() / 1000) + 3600),
  });
  client = new Client({ name: 'test', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([buildServer(env).connect(serverTransport), client.connect(clientTransport)]);
});

afterEach(async () => {
  await client.close();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe('list_completed', () => {
  it('returns only completed tasks and keeps nextPageToken', async () => {
    respondWith({
      items: [task('open', 'needsAction'), task('done', 'completed')],
      nextPageToken: 'p2',
    });
    const result = await client.callTool({ name: 'list_completed', arguments: {} });
    expect(result.structuredContent).toEqual({
      items: [task('done', 'completed')],
      nextPageToken: 'p2',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('skips pages that contain no completed task', async () => {
    respondWith(
      { items: [task('open', 'needsAction')], nextPageToken: 'p2' },
      { items: [task('done', 'completed')] },
    );
    const result = await client.callTool({ name: 'list_completed', arguments: { maxResults: 1 } });
    expect(result.structuredContent).toEqual({ items: [task('done', 'completed')] });
    expect(requestUrl(1).searchParams.get('pageToken')).toBe('p2');
    expect(requestUrl(1).searchParams.get('maxResults')).toBe('1');
  });

  it('stops after 10 pages and returns the token to continue from', async () => {
    for (let i = 1; i <= 11; i++) {
      respondWith({ items: [task(`open${i}`, 'needsAction')], nextPageToken: `after${i}` });
    }
    const result = await client.callTool({ name: 'list_completed', arguments: {} });
    expect(result.structuredContent).toEqual({ items: [], nextPageToken: 'after10' });
    expect(fetchMock).toHaveBeenCalledTimes(10);
  });
});

describe('due', () => {
  it('create_task sends the date as written in the timestamp', async () => {
    respondWith(task('t', 'needsAction'));
    await client.callTool({
      name: 'create_task',
      arguments: { title: 't', due: '2026-05-01T08:00:00+09:00' },
    });
    expect(requestBody(0)).toEqual({ title: 't', due: '2026-05-01T00:00:00.000Z' });
  });

  it('update_task sends null to remove the due date', async () => {
    respondWith(task('t', 'needsAction'));
    const result = await client.callTool({
      name: 'update_task',
      arguments: { taskId: 't', due: null },
    });
    expect(result.isError).toBeFalsy();
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('PATCH');
    expect(requestBody(0)).toEqual({ due: null });
  });

  it('update_task leaves the due date alone when omitted', async () => {
    respondWith(task('t', 'needsAction'));
    await client.callTool({ name: 'update_task', arguments: { taskId: 't', title: 'new' } });
    expect(requestBody(0)).toEqual({ title: 'new' });
  });

  it('update_task rejects an empty due instead of ignoring it', async () => {
    const result = await client.callTool({
      name: 'update_task',
      arguments: { taskId: 't', due: '' },
    });
    expect(result.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
