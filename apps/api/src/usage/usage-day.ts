/** Usage kinds that spend Claude tokens and therefore count against the daily limit. */
export const LIMITED_KINDS = ['CHAT', 'CONTEXTUALIZE'] as const;

/**
 * The calendar date (YYYY-MM-DD) of `now` in `timeZone`. It names the Redis counter, so the
 * counter starts over at local midnight. `en-CA` formats dates as YYYY-MM-DD.
 */
export function localDate(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Redis key of an organization's token counter for one local day. */
export function counterKey(organizationId: string, date: string): string {
  return `usage:tokens:${organizationId}:${date}`;
}
