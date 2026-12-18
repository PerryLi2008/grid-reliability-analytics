/**
 * Feeder outage risk: the chance that a feeder has at least one sustained
 * outage in the coming month.
 *
 * Everything here works on plain values. A feeder's history is an array of
 * sustained-outage counts, one per observed month, oldest first. The row for
 * month t is built from months 0 .. t-1 only, plus facts that are known ahead
 * of time (the feeder's construction, its age, the calendar month), so a
 * prediction never sees the month it is predicting.
 */
import {
  auc,
  brierScore,
  contributions,
  fitBoostedStumps,
  logLoss,
  predictLogOdds,
  sigmoid,
} from './gradientBoosting.js';

/** Months of outage history summarised in the "recent outages" input. */
export const LOOKBACK = 12;
/** Most recent months held out to test the model. */
export const HOLDOUT = 12;
/** Fewest months the model may be fitted on when the test set is held out. */
export const MIN_TRAIN_MONTHS = 12;
export const MIN_HISTORY_MONTHS = LOOKBACK + MIN_TRAIN_MONTHS + HOLDOUT;

/**
 * Fixed model settings; nothing is searched. A feeder's construction is the
 * same on every one of its rows (one row per month), so a side of a split
 * must hold more rows than two feeders can supply. Otherwise a tree could
 * single out one feeder and memorise its record instead of learning from the
 * inputs.
 */
export const RISK_SETTINGS = { rounds: 300, learningRate: 0.05, minLeaf: 100, l2: 1 };

export const RISK_FEATURES = [
  { key: 'overheadMiles', label: 'Overhead line', unit: 'mi' },
  { key: 'undergroundMiles', label: 'Underground line', unit: 'mi' },
  { key: 'equipmentAge', label: 'Equipment age', unit: 'yr' },
  { key: 'recentOutages', label: 'Outages in the prior 12 months', unit: '' },
  { key: 'calendarMonth', label: 'Calendar month', unit: '' },
];

const monthIndex = (month) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
const monthAt = (index) => `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;

/** 'YYYY-MM' that is `offset` months after the given 'YYYY-MM'. */
export const addMonths = (month, offset) => monthAt(monthIndex(month) + offset);

/** Every month from `first` to `last`, both included. */
export function monthRange(first, last) {
  const months = [];
  for (let i = monthIndex(first); i <= monthIndex(last); i += 1) months.push(monthAt(i));
  return months;
}

/**
 * Inputs for predicting `targetMonth`, which is position `t` in the feeder's
 * history. Reads `counts[t - LOOKBACK .. t - 1]` and nothing later.
 *
 * @param {{circuitMiles: number, overheadPct: number, installYear: number}} feeder
 * @param {number[]} counts  sustained outages per observed month, oldest first
 */
export function riskFeatures(feeder, counts, t, targetMonth) {
  const overheadMiles = (feeder.circuitMiles * feeder.overheadPct) / 100;
  let recentOutages = 0;
  for (let k = t - LOOKBACK; k < t; k += 1) recentOutages += counts[k];
  return [
    overheadMiles,
    feeder.circuitMiles - overheadMiles,
    Number(targetMonth.slice(0, 4)) - feeder.installYear,
    recentOutages,
    Number(targetMonth.slice(5, 7)),
  ];
}

/**
 * The benchmark: the share of a feeder's earlier months that had a sustained
 * outage. One imaginary month with an outage and one without are added, so a
 * feeder with a short or spotless record is never given exactly 0 or 1.
 */
export function historicalRate(counts, t) {
  let monthsWithOutage = 0;
  for (let k = 0; k < t; k += 1) if (counts[k] > 0) monthsWithOutage += 1;
  return (monthsWithOutage + 1) / (t + 2);
}

/**
 * One row per feeder and month for every month that has a full look-back
 * behind it. `y` is 1 when the feeder had a sustained outage in that month.
 */
export function buildRiskRows(feeders, months) {
  const rows = [];
  for (let t = LOOKBACK; t < months.length; t += 1) {
    for (const feeder of feeders) {
      rows.push({
        feederId: feeder.feederId,
        month: months[t],
        x: riskFeatures(feeder, feeder.counts, t, months[t]),
        y: feeder.counts[t] > 0 ? 1 : 0,
        baseline: historicalRate(feeder.counts, t),
      });
    }
  }
  return rows;
}

const scores = (y, p) => ({ logLoss: logLoss(y, p), brier: brierScore(y, p), auc: auc(y, p) });

/**
 * Model log-loss minus baseline log-loss on the same rows, with the standard
 * error of that mean difference. Negative favours the model. The error treats
 * rows as independent, which rows from one feeder or one month are not quite,
 * so it is a rough guide to whether a difference is more than noise.
 */
function logLossDifference(y, model, baseline) {
  const loss = (outcome, p) => logLoss([outcome], [p]);
  const diffs = y.map((outcome, i) => loss(outcome, model[i]) - loss(outcome, baseline[i]));
  const mean = diffs.reduce((a, b) => a + b, 0) / diffs.length;
  const variance = diffs.reduce((a, d) => a + (d - mean) ** 2, 0) / (diffs.length - 1);
  return { mean, standardError: Math.sqrt(variance / diffs.length) };
}

/**
 * Fit the risk model, test it on the most recent months, and score every
 * feeder for the month after the history ends.
 *
 * The test is honest about time: the model that is scored on the held-out
 * months was fitted only on the months before them. The model that produces
 * the ranking is then fitted again on all months.
 *
 * @param {object} input
 * @param {Array<{feederId: number, circuitMiles: number, overheadPct: number,
 *                installYear: number, counts: number[]}>} input.feeders
 * @param {string[]} input.months  observed months 'YYYY-MM', oldest first, no gaps
 * @param {object} [input.settings]  passed to fitBoostedStumps
 */
export function assessOutageRisk({ feeders, months, settings = RISK_SETTINGS }) {
  if (months.length < MIN_HISTORY_MONTHS) {
    throw new RangeError(`The risk model needs at least ${MIN_HISTORY_MONTHS} months of outage history`);
  }
  const rows = buildRiskRows(feeders, months);
  const firstTestMonth = months[months.length - HOLDOUT];
  const train = rows.filter((row) => row.month < firstTestMonth);
  const test = rows.filter((row) => row.month >= firstTestMonth);

  const fit = (set) => fitBoostedStumps(set.map((row) => row.x), set.map((row) => row.y), settings);
  const heldOutModel = fit(train);
  const outcomes = test.map((row) => row.y);
  const modelP = test.map((row) => sigmoid(predictLogOdds(heldOutModel, row.x)));
  const baselineP = test.map((row) => row.baseline);
  const evaluation = {
    train: { from: train[0].month, to: train[train.length - 1].month, rows: train.length },
    test: {
      from: firstTestMonth,
      to: months[months.length - 1],
      rows: test.length,
      outageRate: outcomes.reduce((a, b) => a + b, 0) / test.length,
    },
    model: scores(outcomes, modelP),
    baseline: scores(outcomes, baselineP),
    logLossDifference: logLossDifference(outcomes, modelP, baselineP),
  };

  const model = fit(rows);
  const predictedMonth = addMonths(months[months.length - 1], 1);
  const ranked = feeders
    .map((feeder) => {
      const x = riskFeatures(feeder, feeder.counts, months.length, predictedMonth);
      const logOdds = predictLogOdds(model, x);
      const parts = contributions(model, x);
      const monthsWithOutage = feeder.counts.filter((count) => count > 0).length;
      return {
        feederId: feeder.feederId,
        probability: sigmoid(logOdds),
        logOdds,
        historicalRate: monthsWithOutage / months.length,
        monthsWithOutage,
        drivers: RISK_FEATURES.map((feature, j) => ({
          key: feature.key,
          label: feature.label,
          unit: feature.unit,
          value: x[j],
          logOdds: parts[j],
          oddsMultiplier: Math.exp(parts[j]),
        })),
      };
    })
    .sort((a, b) => b.probability - a.probability)
    .map((feeder, i) => ({ rank: i + 1, ...feeder }));

  return {
    predictedMonth,
    history: { from: months[0], to: months[months.length - 1], months: months.length },
    model: {
      name: 'Gradient-boosted one-split trees, log-loss',
      ...model.settings,
      trees: model.stumps.length,
      trainedOn: { from: rows[0].month, to: rows[rows.length - 1].month, rows: rows.length },
      // Score of a typical training row; a feeder's drivers add to this.
      interceptLogOdds: model.intercept,
    },
    evaluation,
    feeders: ranked,
  };
}
