const ISO_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const RFC3339_RE =
  /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

export function assertIsoDate(value: string, field = 'date'): asserts value is string {
  if (!ISO_DATE_RE.test(value)) {
    throw new RangeError(`${field} must be YYYY-MM-DD (got: ${value})`);
  }
}

export function assertRfc3339(value: string, field = 'timestamp'): asserts value is string {
  if (!RFC3339_RE.test(value)) {
    throw new RangeError(`${field} must be RFC3339 (got: ${value})`);
  }
}

/**
 * Normalize a user-supplied `due` value for Google Tasks.
 *
 * Google Tasks records only the date of `due` and discards the time, so we send
 * midnight UTC of the calendar date as written. A timestamp keeps its own local
 * date: converting it to UTC first could move it to the day before or after.
 *
 * - `YYYY-MM-DD`         → `YYYY-MM-DDT00:00:00.000Z`
 * - full RFC3339         → same, using the date part and ignoring time and offset
 * - anything else        → RangeError
 */
export function normalizeDue(input: string, field = 'due'): string {
  if (!ISO_DATE_RE.test(input) && !RFC3339_RE.test(input)) {
    throw new RangeError(`${field} must be YYYY-MM-DD or RFC3339 (got: ${input})`);
  }
  const midnight = `${input.slice(0, 10)}T00:00:00.000Z`;
  const date = new Date(midnight);
  // `Date` rolls days like Feb 30 over to the next month, so compare the result.
  if (
    Number.isNaN(new Date(input).getTime()) ||
    Number.isNaN(date.getTime()) ||
    date.toISOString() !== midnight
  ) {
    throw new RangeError(`${field} is not a valid date: ${input}`);
  }
  return midnight;
}

/**
 * Validate and return a timestamp for filter fields like `completedMin`,
 * `updatedMin`. Google expects RFC3339, so we require it (unlike `due`).
 */
export function assertFilterTimestamp(value: string, field: string): string {
  if (RFC3339_RE.test(value)) return value;
  if (ISO_DATE_RE.test(value)) return `${value}T00:00:00.000Z`;
  throw new RangeError(`${field} must be YYYY-MM-DD or RFC3339 (got: ${value})`);
}
