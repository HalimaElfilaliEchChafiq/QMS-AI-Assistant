import { describe, expect, it } from 'vitest';

import {
  formatDate,
  formatDateTime,
  formatMonth,
  formatMonthShort,
  formatTime,
  relativeDue,
} from '../../components/quality/format';

describe('date formatting', () => {
  it('uses three-letter months, never the locale\'s "Sept"', () => {
    expect(formatDate('2027-09-18')).toBe('18 Sep 2027');
    expect(formatMonth('2027-09')).toBe('Sep 2027');
    expect(formatMonthShort('2027-09')).toBe('Sep');
  });

  it('reads the calendar date of an ISO timestamp without shifting it', () => {
    expect(formatDate('2026-12-22T23:59:00Z')).toBe('22 Dec 2026');
    expect(formatDate('2027-01-01')).toBe('1 Jan 2027');
  });

  it('formats a local time and date-time with 24-hour clock', () => {
    const d = new Date(2026, 11, 22, 9, 5);
    expect(formatTime(d)).toBe('09:05');
    expect(formatDateTime(d)).toBe('22 Dec 2026, 09:05');
  });

  it('describes due dates relative to today', () => {
    expect(relativeDue(-6)).toBe('6 d overdue');
    expect(relativeDue(0)).toBe('due today');
    expect(relativeDue(11)).toBe('in 11 d');
  });
});
