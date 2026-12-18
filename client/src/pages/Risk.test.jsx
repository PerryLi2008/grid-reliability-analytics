import { describe, expect, it } from 'vitest';
import { driverText, topDrivers, verdict } from './Risk.jsx';

const driver = (key, logOdds, extra = {}) => ({ key, label: key, unit: '', value: 1, logOdds, ...extra });

describe('topDrivers', () => {
  const drivers = [
    driver('overheadMiles', 0.4),
    driver('undergroundMiles', 0.01),
    driver('equipmentAge', -0.6),
    driver('recentOutages', 0.2),
    driver('calendarMonth', -0.9),
  ];

  it('orders by size of effect, either direction, and leaves out the shared season', () => {
    expect(topDrivers(drivers).map((d) => d.key)).toEqual(['equipmentAge', 'overheadMiles', 'recentOutages']);
    expect(topDrivers(drivers, 1).map((d) => d.key)).toEqual(['equipmentAge']);
  });

  it('drops effects too small to matter', () => {
    expect(topDrivers([driver('undergroundMiles', 0.01), driver('calendarMonth', 0.5)])).toEqual([]);
  });
});

describe('driverText', () => {
  it('shows the value with its unit', () => {
    expect(driverText(driver('a', 1, { label: 'Overhead line', unit: 'mi', value: 28.24 }))).toBe('Overhead line: 28.2 mi');
    expect(driverText(driver('b', 1, { label: 'Equipment age', unit: 'yr', value: 45 }))).toBe('Equipment age: 45 yr');
    expect(driverText(driver('c', 1, { label: 'Outages in the prior 12 months', value: 18 }))).toBe(
      'Outages in the prior 12 months: 18',
    );
  });
});

describe('verdict', () => {
  it('calls a difference under two standard errors noise', () => {
    expect(verdict({ mean: -0.003, standardError: 0.009 })).toMatch(/cannot tell the two apart/);
  });

  it('names the winner when the difference is larger', () => {
    expect(verdict({ mean: -0.03, standardError: 0.009 })).toMatch(/model’s favour/);
    expect(verdict({ mean: 0.03, standardError: 0.009 })).toMatch(/favour of the historical rate/);
  });
});
