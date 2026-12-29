import type { GoogleTasksClient } from './client';
import { taskListPath } from './path';
import {
  type TaskList,
  TaskListSchema,
  type TaskListsListResponse,
  TaskListsListResponseSchema,
} from './types';

export function listTaskLists(client: GoogleTasksClient): Promise<TaskListsListResponse> {
  return client.requestJson(TaskListsListResponseSchema, {
    path: '/users/@me/lists',
    method: 'GET',
  });
}

export function getTaskList(client: GoogleTasksClient, taskListId: string): Promise<TaskList> {
  return client.requestJson(TaskListSchema, {
    path: taskListPath(taskListId),
    method: 'GET',
  });
}

export function createTaskList(client: GoogleTasksClient, title: string): Promise<TaskList> {
  return client.requestJson(TaskListSchema, {
    path: '/users/@me/lists',
    method: 'POST',
    jsonBody: { title },
  });
}

export function updateTaskList(
  client: GoogleTasksClient,
  taskListId: string,
  title: string,
): Promise<TaskList> {
  return client.requestJson(TaskListSchema, {
    path: taskListPath(taskListId),
    method: 'PATCH',
    jsonBody: { title },
  });
}

export function deleteTaskList(client: GoogleTasksClient, taskListId: string): Promise<void> {
  return client.requestVoid({
    path: taskListPath(taskListId),
    method: 'DELETE',
  });
}
