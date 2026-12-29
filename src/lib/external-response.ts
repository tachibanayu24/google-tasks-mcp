/**
 * Reads responses from Google without letting their bodies into error messages:
 * those reach the conversation and the logs, and a body can hold tokens.
 */
import type { z } from 'zod';

export type ParsedBody<T> = { ok: true; data: T } | { ok: false; reason: string };

function parseJson(text: string): { json: unknown } | null {
  try {
    return { json: JSON.parse(text) };
  } catch {
    // The SyntaxError message quotes the text, so it is dropped.
    return null;
  }
}

/** Validates a JSON body. `reason` names the failing fields, never their values. */
export function parseBody<S extends z.ZodTypeAny>(
  schema: S,
  text: string,
): ParsedBody<z.output<S>> {
  const parsed = parseJson(text);
  if (!parsed) return { ok: false, reason: 'not valid JSON' };
  const result = schema.safeParse(parsed.json);
  if (result.success) return { ok: true, data: result.data };
  const issues = result.error.issues.map(
    (issue) => `${issue.path.join('.') || '(root)'}: ${issue.code}`,
  );
  return { ok: false, reason: issues.join(', ') };
}

function errorField(text: string): unknown {
  const json = parseJson(text)?.json;
  return typeof json === 'object' && json !== null && 'error' in json ? json.error : undefined;
}

/** The `error` code of an OAuth error response, such as `invalid_grant`. */
export function oauthErrorCode(text: string): string {
  const error = errorField(text);
  return typeof error === 'string' && /^[a-z_]{1,40}$/.test(error) ? error : 'no error code';
}

/** The `error.message` of a Google API error response. */
export function googleErrorMessage(text: string): string {
  const error = errorField(text);
  return typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof error.message === 'string'
    ? error.message.slice(0, 240)
    : 'no error message';
}
