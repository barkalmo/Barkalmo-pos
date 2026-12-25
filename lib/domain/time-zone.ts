function dateParts(value: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

export function isCalendarDate(value: string): boolean {
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function nextCalendarDate(value: string): string {
  if (!isCalendarDate(value)) throw new Error("Invalid calendar date");
  return new Date(Date.parse(`${value}T00:00:00.000Z`) + 86400000).toISOString().slice(0, 10);
}

export function dateInTimeZone(value: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

/**
 * Convert a local calendar day's midnight in an IANA time zone into its UTC
 * instant. Iterative offset correction accounts for daylight-saving changes
 * without assuming that every day is exactly 24 hours long.
 */
export function dateAtStartOfDayUtc(value: string, timeZone: string): Date {
  if (!isCalendarDate(value)) throw new Error("Invalid calendar date");
  const [year, month, day] = value.split("-").map(Number);
  const targetWallTime = Date.UTC(year, month - 1, day);
  let candidate = targetWallTime;

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const local = dateParts(new Date(candidate), timeZone);
    const representedWallTime = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second,
    );
    const difference = representedWallTime - targetWallTime;
    if (difference === 0) return new Date(candidate);
    candidate -= difference;
  }

  throw new Error(`Unable to resolve midnight for ${value} in ${timeZone}`);
}
