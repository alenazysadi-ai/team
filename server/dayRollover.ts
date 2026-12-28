export const DEFAULT_DAY_RESET_HOUR = 5;
export const DEFAULT_DAY_RESET_LABEL = '05:00';
export const FALLBACK_TIMEZONE = 'Africa/Casablanca';

export interface LocalDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function isValidIanaTimezone(tz: string): boolean {
  if (!tz || tz.length > 64) return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function getLocalDateParts(date: Date, timeZone: string): LocalDateParts {
  const tz = isValidIanaTimezone(timeZone) ? timeZone : FALLBACK_TIMEZONE;
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value || '0');
  const rawHour = get('hour');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: get('minute'),
    second: get('second'),
  };
}

export function formatIsoDateUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate();
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function normalizeResetHour(resetHour = DEFAULT_DAY_RESET_HOUR): number {
  if (!Number.isFinite(resetHour)) return DEFAULT_DAY_RESET_HOUR;
  const floored = Math.floor(resetHour);
  if (floored < 0 || floored > 23) return DEFAULT_DAY_RESET_HOUR;
  return floored;
}

/**
 * Returns the active workflow day (YYYY-MM-DD) for the given timestamp and timezone.
 * Between 00:00 and (resetHour - 1):59:59, the previous day remains active so
 * late-night workers never get cut off at midnight.
 */
export function getWorkflowDateString(
  now: Date = new Date(),
  timeZone: string = FALLBACK_TIMEZONE,
  resetHour: number = DEFAULT_DAY_RESET_HOUR
): string {
  const p = getLocalDateParts(now, timeZone);
  const cutoff = normalizeResetHour(resetHour);
  const dayOffset = p.hour < cutoff ? -1 : 0;
  const shifted = new Date(Date.UTC(p.year, p.month - 1, p.day + dayOffset));
  return formatIsoDateUtc(shifted);
}

/**
 * Returns milliseconds until the next daily rollover (default 05:00 local time).
 */
export function getMsUntilNextDayReset(
  now: Date = new Date(),
  timeZone: string = FALLBACK_TIMEZONE,
  resetHour: number = DEFAULT_DAY_RESET_HOUR
): number {
  const p = getLocalDateParts(now, timeZone);
  const cutoff = normalizeResetHour(resetHour);
  const secondsPassed = p.hour * 3600 + p.minute * 60 + p.second;
  const resetSeconds = cutoff * 3600;
  const remainingSec =
    secondsPassed < resetSeconds
      ? resetSeconds - secondsPassed
      : 86400 - (secondsPassed - resetSeconds);
  return Math.max(1000, remainingSec * 1000 - now.getMilliseconds());
}
