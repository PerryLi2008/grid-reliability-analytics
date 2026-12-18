import { query } from '../db.js';
import { ApiError } from '../lib/errors.js';
import { MIN_HISTORY_MONTHS, assessOutageRisk, monthRange } from '../modeling/outageRisk.js';

/**
 * Feeders ranked by the chance of a sustained outage in the month after the
 * outage history ends, with a held-out test of the model against each
 * feeder's own historical rate.
 *
 * The model is fitted from the database on every request, like the load
 * forecast: it takes a few tens of milliseconds and can never be stale. The
 * month that holds the latest outage is treated as the last complete month.
 */
export async function getFeederRisk() {
  const [extent, feederRows, countRows] = await Promise.all([
    query(`SELECT to_char(min(outage_date), 'YYYY-MM') AS first_month,
                  to_char(max(outage_date), 'YYYY-MM') AS last_month
             FROM grid.v_outage`),
    query(`SELECT f.feeder_id, f.code, s.name AS substation_name,
                  f.circuit_miles, f.overhead_pct, f.install_year
             FROM grid.feeder f
             JOIN grid.substation s USING (substation_id)
            ORDER BY f.code`),
    // A month belongs to the local (US Eastern) day an outage began, as in
    // every reliability query.
    query(`SELECT feeder_id, to_char(outage_date, 'YYYY-MM') AS month, count(*)::int AS outages
             FROM grid.v_outage
            WHERE is_sustained
            GROUP BY feeder_id, to_char(outage_date, 'YYYY-MM')`),
  ]);

  const { first_month: firstMonth, last_month: lastMonth } = extent.rows[0];
  const months = firstMonth ? monthRange(firstMonth, lastMonth) : [];
  if (months.length < MIN_HISTORY_MONTHS) {
    throw new ApiError(
      422,
      'insufficient_history',
      `The risk model needs at least ${MIN_HISTORY_MONTHS} months of outage history`,
    );
  }

  const position = new Map(months.map((month, i) => [month, i]));
  const feeders = new Map(
    feederRows.rows.map((row) => [
      row.feeder_id,
      {
        feederId: row.feeder_id,
        code: row.code,
        substationName: row.substation_name,
        circuitMiles: row.circuit_miles,
        overheadPct: row.overhead_pct,
        installYear: row.install_year,
        counts: new Array(months.length).fill(0),
      },
    ]),
  );
  for (const row of countRows.rows) feeders.get(row.feeder_id).counts[position.get(row.month)] = row.outages;

  const result = assessOutageRisk({ feeders: [...feeders.values()], months });
  return {
    ...result,
    feeders: result.feeders.map((scored) => {
      const { code, substationName } = feeders.get(scored.feederId);
      return { ...scored, code, substationName };
    }),
  };
}
