import { counterKey, localDate } from './usage-day';

describe('localDate', () => {
  it('uses the calendar date of the time zone, not of UTC', () => {
    // 02:30 UTC is still 23:30 of the previous day in São Paulo (UTC-3).
    const now = new Date('2026-12-28T02:30:00Z');
    expect(localDate(now, 'America/Sao_Paulo')).toBe('2026-12-27');
    expect(localDate(now, 'UTC')).toBe('2026-12-28');
  });

  it('changes day exactly at local midnight', () => {
    expect(localDate(new Date('2026-12-28T02:59:59Z'), 'America/Sao_Paulo')).toBe('2026-12-27');
    expect(localDate(new Date('2026-12-28T03:00:00Z'), 'America/Sao_Paulo')).toBe('2026-12-28');
  });
});

describe('counterKey', () => {
  it('is scoped by organization and day', () => {
    expect(counterKey('org-1', '2026-12-28')).toBe('usage:tokens:org-1:2026-12-28');
  });
});
