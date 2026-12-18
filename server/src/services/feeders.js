import { config } from '../config.js';
import { query } from '../db.js';
import { applyScenario, capacityCheck } from '../modeling/capacity.js';
import { backtest, fitHoltWinters, forecastHoltWinters } from '../modeling/holtWinters.js';
import { ApiError } from '../lib/errors.js';

const FEEDER_SELECT = `
  SELECT f.feeder_id, f.code, f.voltage_kv, f.customers_served, f.rating_mva,
         f.circuit_miles, f.overhead_pct,
         s.substation_id, s.name AS substation_name, s.region,
         p.annual_peak_mw
    FROM grid.feeder f
    JOIN grid.substation s USING (substation_id)
    LEFT JOIN LATERAL (
         -- Highest monthly peak in the latest twelve months of load history.
         SELECT max(l.peak_mw) AS annual_peak_mw
           FROM grid.feeder_load_monthly l
          WHERE l.feeder_id = f.feeder_id
            AND l.month > (SELECT max(month) FROM grid.feeder_load_monthly) - interval '12 months'
    ) p ON true`;

function toFeeder(row) {
  const ratingMw = row.rating_mva * config.powerFactor;
  return {
    feederId: row.feeder_id,
    code: row.code,
    substationId: row.substation_id,
    substationName: row.substation_name,
    region: row.region,
    voltageKv: row.voltage_kv,
    customersServed: row.customers_served,
    ratingMva: row.rating_mva,
    ratingMw,
    circuitMiles: row.circuit_miles,
    overheadPct: row.overhead_pct,
    annualPeakMw: row.annual_peak_mw,
    loadingPct: row.annual_peak_mw === null ? null : (100 * row.annual_peak_mw) / ratingMw,
  };
}

export async function listFeeders() {
  const { rows } = await query(`${FEEDER_SELECT} ORDER BY f.code`);
  return rows.map(toFeeder);
}

export async function getFeeder(feederId) {
  const { rows } = await query(`${FEEDER_SELECT} WHERE f.feeder_id = $1`, [feederId]);
  return rows.length ? toFeeder(rows[0]) : null;
}

export async function listSubstations() {
  const { rows } = await query(
    'SELECT substation_id AS "substationId", code, name, region FROM grid.substation ORDER BY name',
  );
  return rows;
}

/** 'YYYY-MM' that is `offset` months after the given 'YYYY-MM'. */
function addMonths(month, offset) {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + offset;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/**
 * Monthly peak-load forecast for a feeder, a what-if scenario on top of it,
 * and the month each one first reaches the feeder's planning threshold and
 * rating.
 */
export async function getForecast(feederId, { horizon, growthPct, addedMw, startMonth }) {
  const feeder = await getFeeder(feederId);
  if (!feeder) return null;

  const { rows } = await query(
    `SELECT to_char(month, 'YYYY-MM') AS month, peak_mw
       FROM grid.feeder_load_monthly
      WHERE feeder_id = $1
      ORDER BY month`,
    [feederId],
  );
  const history = rows.map((row) => ({ month: row.month, peakMw: row.peak_mw }));
  const series = history.map((point) => point.peakMw);
  if (series.length < 24) {
    throw new ApiError(422, 'insufficient_history', 'A forecast needs at least 24 months of load history');
  }

  const fit = fitHoltWinters(series, 12);
  const lastMonth = history[history.length - 1].month;
  const baseline = forecastHoltWinters(fit, horizon).map((point) => ({
    month: addMonths(lastMonth, point.h),
    peakMw: point.mean,
    lower: point.lower,
    upper: point.upper,
  }));
  const scenarioActive = growthPct !== 0 || addedMw !== 0;
  const scenario = applyScenario(baseline, { growthPct, addedMw, startMonth });

  return {
    feeder,
    ratingMw: feeder.ratingMw,
    planningThresholdMw: feeder.ratingMw * config.planningThreshold,
    assumptions: {
      powerFactor: config.powerFactor,
      planningThresholdPct: 100 * config.planningThreshold,
      intervalPct: 80,
    },
    model: {
      name: 'Holt-Winters additive, 12-month season',
      alpha: fit.alpha,
      beta: fit.beta,
      gamma: fit.gamma,
      residualSigmaMw: fit.sigma,
      trendMwPerYear: fit.trend * 12,
    },
    backtest: backtest(series, 12),
    history,
    forecast: baseline.map((point, i) => ({
      ...point,
      scenarioMw: scenarioActive ? scenario[i].peakMw : null,
    })),
    scenario: scenarioActive ? { growthPct, addedMw, startMonth } : null,
    capacity: {
      baseline: capacityCheck(baseline, feeder.ratingMw, config.planningThreshold),
      scenario: scenarioActive
        ? capacityCheck(scenario, feeder.ratingMw, config.planningThreshold)
        : null,
    },
  };
}
