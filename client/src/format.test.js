import { describe, expect, it } from 'vitest';
import {
  fmtDate,
  fmtDuration,
  fmtMonth,
  fmtNumber,
  fmtPeriod,
  fmtUtcHour,
  fromLocalInput,
  pctChange,
  toLocalInput,
} from './format.js';
import { queryString } from './api.js';

describe('formatters', () => {
  it('formats numbers and shows a dash for missing values', () => {
    expect(fmtNumber(1234.56, 1)).toBe('1,234.6');
    expect(fmtNumber(0)).toBe('0');
    expect(fmtNumber(null)).toBe('–');
  });

  it('formats months, dates and periods without time-zone drift', () => {
    expect(fmtMonth('2026-03')).toBe('Mar 2026');
    expect(fmtDate('2026-11-30')).toBe('Nov 30, 2026');
    expect(fmtPeriod({ from: '2026-01-01', to: '2026-11-30' })).toBe('Jan 1 – Nov 30, 2026');
    expect(fmtUtcHour('2026-11-17T14:00:00Z')).toBe('Nov 17, 2026 14:00 UTC');
  });

  it('formats durations at three scales', () => {
    expect(fmtDuration(2.6)).toBe('2.6 min');
    expect(fmtDuration(42.4)).toBe('42 min');
    expect(fmtDuration(125.4)).toBe('2 h 05 min');
  });

  it('computes percentage change and refuses a zero base', () => {
    expect(pctChange(110, 100)).toBeCloseTo(10);
    expect(pctChange(5, 0)).toBeNull();
  });

  it('round-trips a datetime-local value through ISO', () => {
    expect(toLocalInput(fromLocalInput('2026-12-01T08:30'))).toBe('2026-12-01T08:30');
  });
});

describe('queryString', () => {
  it('drops empty values and keeps zero and false', () => {
    expect(queryString({ a: 1, b: '', c: null, d: undefined, e: 0, f: false })).toBe('?a=1&e=0&f=false');
    expect(queryString({})).toBe('');
  });
});
