import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyScenario, capacityCheck } from '../src/modeling/capacity.js';
import { backtest, fitHoltWinters, forecastHoltWinters, mape } from '../src/modeling/holtWinters.js';
import { classifyMajorEventDays, reliabilityIndices } from '../src/modeling/reliabilityIndices.js';

const close = (actual, expected, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

describe('reliabilityIndices', () => {
  it('computes SAIFI, SAIDI and CAIDI from the IEEE 1366 definitions', () => {
    const result = reliabilityIndices({
      customersInterrupted: 400,
      customerMinutes: 30_000,
      customersServed: 4000,
    });
    close(result.saifi, 0.1);
    close(result.saidi, 7.5);
    close(result.caidi, 75);
  });

  it('reports zero CAIDI when nobody was interrupted', () => {
    const result = reliabilityIndices({ customersInterrupted: 0, customerMinutes: 0, customersServed: 10 });
    assert.deepEqual(result, { saifi: 0, saidi: 0, caidi: 0 });
  });

  it('rejects a system with no customers', () => {
    assert.throws(
      () => reliabilityIndices({ customersInterrupted: 1, customerMinutes: 1, customersServed: 0 }),
      RangeError,
    );
  });
});

describe('classifyMajorEventDays', () => {
  // 2024: daily SAIDI alternates e^-1 and e^1, so ln values have mean 0 and a
  // sample standard deviation just above 1.
  const year2024 = Array.from({ length: 100 }, (_, i) => ({
    date: `2024-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`,
    saidi: Math.exp(i % 2 === 0 ? -1 : 1),
  }));

  it('sets the threshold at exp(alpha + 2.5 beta) of the prior years', () => {
    const { thresholds } = classifyMajorEventDays([...year2024, { date: '2025-06-01', saidi: 1 }]);
    const t2025 = thresholds.find((t) => t.year === 2025);
    assert.equal(t2025.basis, 'prior-years');
    assert.equal(t2025.sampleDays, 100);
    close(t2025.alpha, 0);
    const beta = Math.sqrt(100 / 99);
    close(t2025.tmed, Math.exp(2.5 * beta), 1e-9);
  });

  it('flags only the days above the threshold', () => {
    const { majorEventDays } = classifyMajorEventDays([
      ...year2024,
      { date: '2025-06-01', saidi: 5 },
      { date: '2025-08-07', saidi: 80 },
    ]);
    assert.deepEqual(majorEventDays.map((d) => d.date), ['2025-08-07']);
  });

  it('scores the first year against itself and ignores zero-SAIDI days', () => {
    const { thresholds } = classifyMajorEventDays([...year2024, { date: '2024-12-31', saidi: 0 }]);
    assert.equal(thresholds.length, 1);
    assert.equal(thresholds[0].basis, 'same-year');
    assert.equal(thresholds[0].sampleDays, 100);
  });
});

describe('Holt-Winters', () => {
  const season = [3, 1, -2, -4, -2, 2, 5, 4, 0, -3, -2, -2];
  const series = (n) => Array.from({ length: n }, (_, t) => 50 + 0.5 * t + season[t % 12]);

  it('reproduces a noise-free trend plus season', () => {
    const fit = fitHoltWinters(series(48));
    const forecast = forecastHoltWinters(fit, 12);
    forecast.forEach((point, i) => close(point.mean, 50 + 0.5 * (48 + i) + season[i % 12], 1e-6));
  });

  it('widens the prediction interval as the horizon grows', () => {
    const noisy = series(60).map((value, t) => value + Math.sin(t * 12.9898) * 1.5);
    const forecast = forecastHoltWinters(fitHoltWinters(noisy), 24);
    const width = (point) => point.upper - point.lower;
    assert.ok(width(forecast[0]) > 0);
    assert.ok(width(forecast[23]) > width(forecast[0]));
    forecast.forEach((point) => assert.ok(point.lower < point.mean && point.mean < point.upper));
  });

  it('needs two full seasons', () => {
    assert.throws(() => fitHoltWinters(series(23)), RangeError);
  });

  it('backtests against the seasonal-naive benchmark', () => {
    const result = backtest(series(48));
    assert.equal(result.holdout, 12);
    assert.ok(result.mapeModel < 0.001);
    // Same month last year misses a full year of trend: 6 on roughly 70.
    assert.ok(result.mapeSeasonalNaive > 5);
    assert.equal(backtest(series(30)), null);
  });

  it('computes MAPE in percent', () => {
    close(mape([100, 200], [110, 180]), 10);
  });
});

describe('capacity screening', () => {
  const baseline = [
    { month: '2027-01', peakMw: 8.0 },
    { month: '2027-02', peakMw: 8.5 },
    { month: '2027-03', peakMw: 9.2 },
    { month: '2027-04', peakMw: 9.9 },
  ];

  it('finds the first month at the planning threshold and at the rating', () => {
    assert.deepEqual(capacityCheck(baseline, 10, 0.9), {
      planningTriggerMonth: '2027-03',
      overloadMonth: null,
      peakMonth: '2027-04',
      peakLoadingPct: 99,
    });
  });

  it('adds a block load from its start month onward', () => {
    const scenario = applyScenario(baseline, { addedMw: 1.5, startMonth: '2027-03' });
    assert.deepEqual(scenario.map((p) => p.peakMw), [8.0, 8.5, 10.7, 11.4]);
    assert.equal(capacityCheck(scenario, 10).overloadMonth, '2027-03');
  });

  it('compounds extra growth monthly', () => {
    const flat = Array.from({ length: 12 }, (_, i) => ({ month: `2027-${String(i + 1).padStart(2, '0')}`, peakMw: 10 }));
    const scenario = applyScenario(flat, { growthPct: 6 });
    close(scenario[11].peakMw, 10.6);
    assert.ok(scenario[0].peakMw > 10 && scenario[0].peakMw < scenario[11].peakMw);
  });
});
