import { describe, expect, it } from 'vitest';

import {
  formatDate,
  formatDateTime,
  formatMonth,
  formatMonthShort,
  formatTime,
  laterOf,
  programmeName,
  readableProgrammeMonth,
  relativeDue,
  todayIso,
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

  it("takes today's date from the plant's time zone, not UTC", () => {
    // 23:30 UTC on 22 Dec is already 23 Dec in Berlin and still 22 Dec in New York.
    const late = new Date('2026-12-22T23:30:00Z');
    expect(todayIso(late, 'Europe/Berlin')).toBe('2026-12-23');
    expect(todayIso(late, 'America/New_York')).toBe('2026-12-22');
    expect(todayIso(late, 'UTC')).toBe('2026-12-22');
  });
});

describe('laterOf', () => {
  it('returns whichever timestamp is present', () => {
    expect(laterOf(null, '2026-12-01T10:00:00Z')).toBe('2026-12-01T10:00:00Z');
    expect(laterOf('2026-12-01T10:00:00Z', undefined)).toBe(
      '2026-12-01T10:00:00Z',
    );
    expect(laterOf(null, null)).toBeNull();
  });

  it('compares instants, not strings', () => {
    // 09:00 at +02:00 is 07:00 UTC, earlier than 08:00 UTC.
    expect(laterOf('2026-12-01T09:00:00+02:00', '2026-12-01T08:00:00Z')).toBe(
      '2026-12-01T08:00:00Z',
    );
  });
});

describe('programmeName', () => {
  it('drops the start month a stored title ends with', () => {
    expect(programmeName('IATF 16949 internal audit programme 2026-12')).toBe(
      'IATF 16949 internal audit programme',
    );
    expect(programmeName('Supplier audits')).toBe('Supplier audits');
  });
});

describe('readableProgrammeMonth', () => {
  it('writes the start month of a programme title in words', () => {
    expect(
      readableProgrammeMonth(
        'Planned IATF 16949 internal audit programme 2026-12 (17 audits)',
      ),
    ).toBe(
      'Planned IATF 16949 internal audit programme starting Dec 2026 (17 audits)',
    );
  });

  it('leaves other text and impossible months alone', () => {
    expect(readableProgrammeMonth('Saved 8D-2026-017')).toBe(
      'Saved 8D-2026-017',
    );
    expect(readableProgrammeMonth('programme 2026-13')).toBe(
      'programme 2026-13',
    );
  });
});
