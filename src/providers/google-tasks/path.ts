/**
 * Paths of the Google Tasks API. IDs are validated here because an empty one,
 * `.` or `..` would turn the URL into that of another resource.
 */
const ID_PATTERN = /^[\w@-]+$/;

function idSegment(name: 'taskListId' | 'taskId', id: string): string {
  if (!ID_PATTERN.test(id)) {
    const source = name === 'taskListId' ? 'list_tasklists' : 'list_tasks';
    throw new Error(`Invalid ${name}. Use \`${source}\` to discover valid ids.`);
  }
  return encodeURIComponent(id);
}

/** A list as a resource of its own. */
export function taskListPath(taskListId: string): string {
  return `/users/@me/lists/${idSegment('taskListId', taskListId)}`;
}

/** The tasks of a list. */
export function tasksPath(taskListId: string): string {
  return `/lists/${idSegment('taskListId', taskListId)}/tasks`;
}

export function taskPath(taskListId: string, taskId: string): string {
  return `${tasksPath(taskListId)}/${idSegment('taskId', taskId)}`;
}

export function clearPath(taskListId: string): string {
  return `/lists/${idSegment('taskListId', taskListId)}/clear`;
}
