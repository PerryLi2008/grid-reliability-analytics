import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import {
  auc,
  brierScore,
  contributions,
  fitBoostedStumps,
  logLoss,
  predictLogOdds,
  predictProbability,
  sigmoid,
} from '../src/modeling/gradientBoosting.js';
import {
  assessOutageRisk,
  buildRiskRows,
  historicalRate,
  monthRange,
  riskFeatures,
} from '../src/modeling/outageRisk.js';
import { agingFactor, generate } from '../src/seed/generate.js';
import { loadDataset } from '../src/seed/load.js';
import { pool, resetDb } from './helpers.js';

const close = (actual, expected, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

describe('gradient-boosted stumps', () => {
  it('takes the Newton step on the best split', () => {
    // Start: p = 0.5 for every row, so g = y - p = -0.5, -0.5, 0.5, 0.5 and
    // h = 0.25 each. Splitting between 2 and 3 gives sum(g) / sum(h) =
    // -1 / 0.5 = -2 on the left and +2 on the right, the largest gain.
    const model = fitBoostedStumps([[1], [2], [3], [4]], [0, 0, 1, 1], {
      rounds: 1,
      learningRate: 1,
      minLeaf: 1,
      l2: 0,
    });
    assert.deepEqual(model.stumps, [{ feature: 0, threshold: 2.5, left: -2, right: 2 }]);
    close(predictProbability(model, [1]), sigmoid(-2));
    close(predictProbability(model, [4]), sigmoid(2));
  });

  it('predicts the overall rate before any tree is added', () => {
    const model = fitBoostedStumps([[1], [2], [3], [4]], [0, 0, 0, 1], { rounds: 0 });
    close(predictProbability(model, [3]), 0.25);
  });

  // 400 rows. The outcome is likely (80%) past age 60 and unlikely (20%)
  // below it; the second feature is unrelated to it.
  const X = Array.from({ length: 400 }, (_, i) => [i % 100, (i * 7) % 13]);
  const y = X.map(([age], i) => {
    const unusual = (Math.floor(i / 100) + age) % 5 === 0;
    return (age > 60) !== unusual ? 1 : 0;
  });
  const model = fitBoostedStumps(X, y);

  it('finds a threshold and ignores an unrelated feature', () => {
    assert.equal(model.stumps[0].feature, 0);
    assert.equal(model.stumps[0].threshold, 60.5);
    close(predictProbability(model, [80, 6]), 0.8, 0.06);
    close(predictProbability(model, [20, 6]), 0.2, 0.06);
    // No ramp on either side of the threshold: a straight line cannot do this.
    close(predictProbability(model, [95, 6]), predictProbability(model, [65, 6]), 0.06);
    X.forEach((x) => assert.ok(Math.abs(contributions(model, x)[1]) < 0.3));
  });

  it('splits a score exactly into one contribution per feature', () => {
    const x = [72, 4];
    close(model.intercept + contributions(model, x).reduce((a, b) => a + b, 0), predictLogOdds(model, x));
    // No interactions: a feature's contribution does not depend on the others.
    assert.equal(contributions(model, [72, 4])[0], contributions(model, [72, 11])[0]);
    // Contributions are measured against the average training row.
    for (const j of [0, 1]) {
      close(X.reduce((total, row) => total + contributions(model, row)[j], 0) / X.length, 0);
    }
  });

  it('never puts fewer than minLeaf rows on one side', () => {
    const strict = fitBoostedStumps(X, y, { rounds: 50, minLeaf: 150 });
    for (const stump of strict.stumps) {
      const left = X.filter((x) => x[stump.feature] <= stump.threshold).length;
      assert.ok(left >= 150 && X.length - left >= 150);
    }
  });

  it('rejects an empty or mismatched training set', () => {
    assert.throws(() => fitBoostedStumps([], []), RangeError);
    assert.throws(() => fitBoostedStumps([[1]], [1, 0]), RangeError);
  });
});

describe('probability scores', () => {
  it('computes log-loss and the Brier score', () => {
    close(logLoss([1, 0], [0.8, 0.2]), -Math.log(0.8));
    close(brierScore([1, 0], [0.8, 0.4]), (0.04 + 0.16) / 2);
  });

  it('computes AUC as the share of correctly ordered pairs', () => {
    // Pairs (outage, no outage): 0.35 > 0.1 yes, 0.35 > 0.4 no, 0.8 beats both.
    close(auc([0, 0, 1, 1], [0.1, 0.4, 0.35, 0.8]), 0.75);
    close(auc([0, 1], [0.5, 0.5]), 0.5);
    assert.equal(auc([1, 1], [0.2, 0.9]), null);
  });
});

describe('outage-risk inputs', () => {
  const feeder = { feederId: 1, circuitMiles: 10, overheadPct: 80, installYear: 1980 };
  const counts = [1, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 3, 5, 9];
  const months = monthRange('2022-01', '2023-02');

  it('lists consecutive months across a year end', () => {
    assert.equal(months.length, 14);
    assert.deepEqual(months.slice(11), ['2022-12', '2023-01', '2023-02']);
  });

  it('builds a row from the twelve months before the target', () => {
    // Overhead 8 mi, underground 2 mi, age 2023 - 1980, 1 + 2 + 3 = 6 outages, January.
    assert.deepEqual(riskFeatures(feeder, counts, 12, '2023-01'), [8, 2, 43, 6, 1]);
    // One month later the window drops January 2022 and takes in January 2023.
    assert.deepEqual(riskFeatures(feeder, counts, 13, '2023-02'), [8, 2, 43, 10, 2]);
  });

  it('never reads the month being predicted or anything after it', () => {
    const changed = [...counts.slice(0, 12), 99, 99];
    assert.deepEqual(riskFeatures(feeder, changed, 12, '2023-01'), riskFeatures(feeder, counts, 12, '2023-01'));
    assert.equal(historicalRate(changed, 12), historicalRate(counts, 12));
  });

  it('smooths the historical rate with one month each way', () => {
    // 2 of 4 earlier months had an outage: (2 + 1) / (4 + 2).
    close(historicalRate([1, 0, 2, 0, 7], 4), 0.5);
    // 3 of 12: (3 + 1) / (12 + 2).
    close(historicalRate(counts, 12), 4 / 14);
    close(historicalRate(counts, 0), 0.5);
  });

  it('labels a row with whether the target month had a sustained outage', () => {
    const quiet = { ...feeder, feederId: 2, counts: new Array(14).fill(0) };
    const rows = buildRiskRows([{ ...feeder, counts }, quiet], months);
    assert.deepEqual(
      rows.map((row) => [row.feederId, row.month, row.y]),
      [[1, '2023-01', 1], [2, '2023-01', 0], [1, '2023-02', 1], [2, '2023-02', 0]],
    );
  });
});

describe('assessOutageRisk', () => {
  // Ten feeders, 48 months. Old feeders (installed 1970) have an outage two
  // months in three, young ones one month in six.
  const months = monthRange('2022-01', '2025-12');
  const feeders = Array.from({ length: 10 }, (_, i) => {
    const old = i < 5;
    return {
      feederId: i + 1,
      circuitMiles: 10 + i,
      overheadPct: 50,
      installYear: old ? 1970 : 2010,
      counts: months.map((_, t) => ((t + i) % (old ? 3 : 6) < (old ? 2 : 1) ? 1 : 0)),
    };
  });
  const result = assessOutageRisk({ feeders, months, settings: { rounds: 100, minLeaf: 20 } });

  it('holds out the last twelve months and fits on the months before them', () => {
    assert.equal(result.predictedMonth, '2026-01');
    assert.deepEqual(result.evaluation.train, { from: '2023-01', to: '2024-12', rows: 240 });
    assert.equal(result.evaluation.test.from, '2025-01');
    assert.equal(result.evaluation.test.to, '2025-12');
    assert.equal(result.evaluation.test.rows, 120);
    // (5 x 2/3 + 5 x 1/6) / 10
    close(result.evaluation.test.outageRate, 5 / 12);
    assert.equal(result.model.trainedOn.rows, 360);
  });

  it('ranks the old feeders first and explains each score', () => {
    assert.deepEqual(result.feeders.map((f) => f.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.deepEqual(result.feeders.slice(0, 5).map((f) => f.feederId).sort(), [1, 2, 3, 4, 5]);
    for (const feeder of result.feeders) {
      const total = feeder.drivers.reduce((sum, driver) => sum + driver.logOdds, 0);
      close(sigmoid(result.model.interceptLogOdds + total), feeder.probability);
    }
    const age = result.feeders[0].drivers.find((driver) => driver.key === 'equipmentAge');
    assert.equal(age.value, 56);
    assert.ok(age.oddsMultiplier > 1.5);
    close(result.feeders[0].historicalRate, 32 / 48);
  });

  it('needs three years of history', () => {
    assert.throws(
      () => assessOutageRisk({ feeders: feeders.map((f) => ({ ...f, counts: f.counts.slice(0, 35) })), months: months.slice(0, 35) }),
      RangeError,
    );
  });
});

describe('seed data', () => {
  const data = generate(42);

  it('keeps the size of the demo data set', () => {
    assert.equal(data.feeders.length, 36);
    assert.equal(data.outages.length, 1361);
    assert.equal(data.meters.length, 216);
    assert.equal(data.deliveries.reduce((total, d) => total + d.readings.length, 0), 71539);
  });

  it('is the same on every run and never repeats a feeder and start time', () => {
    assert.deepEqual(generate(42).outages, data.outages);
    const keys = new Set(data.outages.map((o) => `${o.feederCode}|${o.started_at.getTime()}`));
    assert.equal(keys.size, data.outages.length);
  });

  it('raises the failure rate sharply between 38 and 42 years of age', () => {
    assert.deepEqual([10, 38, 40, 42, 60].map(agingFactor), [1, 1, 1.75, 2.5, 2.5]);
    data.feeders.forEach((f) => assert.ok(f.install_year >= 1968 && f.install_year <= 2012));
  });
});

describe('GET /api/risk/feeders on the demo data', () => {
  const api = () => request(createApp());
  let body;

  before(async () => {
    await resetDb();
    await loadDataset({ ...generate(42), meters: [], deliveries: [] });
    ({ body } = await api().get('/api/risk/feeders').expect(200));
  });
  after(() => pool.end());

  it('scores every feeder for the month after the history ends', () => {
    assert.equal(body.predictedMonth, '2026-12');
    assert.deepEqual(body.history, { from: '2022-01', to: '2026-11', months: 59 });
    assert.equal(body.feeders.length, 36);
    body.feeders.forEach((feeder, i) => {
      assert.equal(feeder.rank, i + 1);
      assert.ok(feeder.probability > 0 && feeder.probability < 1);
      if (i > 0) assert.ok(feeder.probability <= body.feeders[i - 1].probability);
      const total = feeder.drivers.reduce((sum, driver) => sum + driver.logOdds, 0);
      close(sigmoid(body.model.interceptLogOdds + total), feeder.probability);
    });
  });

  it('reports each feeder\'s own record, which matches a direct count', async () => {
    const top = body.feeders[0];
    const { rows } = await pool.query(
      `SELECT count(DISTINCT to_char(outage_date, 'YYYY-MM'))::int AS months
         FROM grid.v_outage WHERE is_sustained AND feeder_id = $1`,
      [top.feederId],
    );
    assert.equal(top.monthsWithOutage, rows[0].months);
    close(top.historicalRate, rows[0].months / 59);
    assert.match(top.code, /^[A-Z]{3}-10\d$/);
  });

  it('tests on the latest 12 months against the historical-rate baseline', () => {
    const { evaluation } = body;
    assert.deepEqual(evaluation.train, { from: '2023-01', to: '2025-11', rows: 36 * 35 });
    assert.equal(evaluation.test.from, '2025-12');
    assert.equal(evaluation.test.rows, 36 * 12);
    // The figures quoted in the README. On this data the model ranks feeders
    // better than the baseline; its log-loss is lower by less than the noise.
    close(evaluation.model.logLoss, 0.6, 0.005);
    close(evaluation.baseline.logLoss, 0.603, 0.005);
    close(evaluation.model.auc, 0.708, 0.01);
    close(evaluation.baseline.auc, 0.682, 0.01);
    assert.ok(Math.abs(evaluation.logLossDifference.mean) < 2 * evaluation.logLossDifference.standardError);
  });

  it('is served in read-only demo mode', async () => {
    await request(createApp({ readOnly: true })).get('/api/risk/feeders').expect(200);
  });
});
