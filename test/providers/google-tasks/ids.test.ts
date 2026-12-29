import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleTasksClient } from '../../../src/providers/google-tasks/client';
import * as tasklists from '../../../src/providers/google-tasks/tasklists';
import * as tasks from '../../../src/providers/google-tasks/tasks';
import { createMockEnv } from '../../helpers/mock-env';

const LIST = 'MTIzNDU2Nzg5MDEyMzQ1Njc4OTA6MDow';
const TASK = 'dGhpcy1pc19hLXRhc2staWQ';

const fetchMock = vi.fn<typeof fetch>();
let client: GoogleTasksClient;

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  client = new GoogleTasksClient(
    createMockEnv({
      access_token: 'token',
      refresh_token: 'refresh',
      expires_at: String(Math.floor(Date.now() / 1000) + 3600),
    }),
  );
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

type Call = (id: string) => Promise<unknown>;

const byListId: [string, Call][] = [
  ['listTasks', (id) => tasks.listTasks(client, { taskListId: id })],
  ['listCompletedTasks', (id) => tasks.listCompletedTasks(client, { taskListId: id })],
  ['getTask', (id) => tasks.getTask(client, id, TASK)],
  ['createTask', (id) => tasks.createTask(client, { taskListId: id, title: 't' })],
  ['patchTask', (id) => tasks.patchTask(client, { taskListId: id, taskId: TASK })],
  ['moveTask', (id) => tasks.moveTask(client, { taskListId: id, taskId: TASK })],
  ['deleteTask', (id) => tasks.deleteTask(client, id, TASK)],
  ['clearCompleted', (id) => tasks.clearCompleted(client, id)],
  ['getTaskList', (id) => tasklists.getTaskList(client, id)],
  ['updateTaskList', (id) => tasklists.updateTaskList(client, id, 't')],
  ['deleteTaskList', (id) => tasklists.deleteTaskList(client, id)],
];
const byTaskId: [string, Call][] = [
  ['getTask', (id) => tasks.getTask(client, LIST, id)],
  ['patchTask', (id) => tasks.patchTask(client, { taskListId: LIST, taskId: id })],
  ['moveTask', (id) => tasks.moveTask(client, { taskListId: LIST, taskId: id })],
  ['deleteTask', (id) => tasks.deleteTask(client, LIST, id)],
];

const INVALID = ['', '.', '..', '../x', 'a/b', 'a?b', 'a#b', 'a b', '%2e%2e', `${LIST}\n`];

describe.each([
  ['taskListId', byListId],
  ['taskId', byTaskId],
] as const)('%s', (name, calls) => {
  it.each(calls)('%s sends no request for an invalid id', async (_fn, call) => {
    for (const id of INVALID) {
      await expect((async () => call(id))()).rejects.toThrow(`Invalid ${name}`);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('valid ids', () => {
  it.each([
    ['@default', '%40default'],
    [LIST, LIST],
  ])('accepts the list id %s', async (listId, segment) => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await tasks.deleteTask(client, listId, TASK);
    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).pathname).toBe(
      `/tasks/v1/lists/${segment}/tasks/${TASK}`,
    );
  });
});
