import { query } from '../db.js';
import { notFound } from '../lib/errors.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

// Shared scope filter: $2 = substation id or null, $3 = feeder id or null.
const SCOPE = `($2::int IS NULL OR f.substation_id = $2) AND ($3::int IS NULL OR m.feeder_id = $3)`;

/** Deliveries in arrival order, each with the number of rows it carried. */
export async function listDeliveries() {
  const { rows } = await query(`
    SELECT d.delivery_id AS "deliveryId", d.label, d.received_at AS "receivedAt",
           d.window_start AS "windowStart", d.window_end AS "windowEnd",
           count(r.meter_id) AS "readings", count(DISTINCT r.meter_id) AS "meters"
      FROM grid.meter_delivery d
      LEFT JOIN grid.meter_reading r USING (delivery_id)
     GROUP BY d.delivery_id
     ORDER BY d.delivery_id`);
  return rows;
}

/**
 * The delivery a report is "as of" (the latest when none is named) and the
 * reporting window: the span covered by every delivery up to that one.
 */
async function resolveAsOf(asOf) {
  const { rows } = await query(
    `SELECT d.delivery_id AS "deliveryId", d.label, d.received_at AS "receivedAt",
            w.window_start, w.window_end
       FROM grid.meter_delivery d
      CROSS JOIN LATERAL (
            SELECT min(window_start) AS window_start, max(window_end) AS window_end
              FROM grid.meter_delivery
             WHERE delivery_id <= d.delivery_id
      ) w
      WHERE d.delivery_id = coalesce($1::int, (SELECT max(delivery_id) FROM grid.meter_delivery))`,
    [asOf ?? null],
  );
  if (!rows.length) throw notFound('Delivery');
  const { window_start: start, window_end: end, ...delivery } = rows[0];
  return { delivery, window: { start, end, intervalsPerMeter: (end - start) / HOUR_MS } };
}

const coveragePct = (observed, expected) => (expected > 0 ? (100 * observed) / expected : null);

function meterStatus(observed, expected) {
  if (observed === 0) return 'silent';
  return observed < expected ? 'partial' : 'complete';
}

/**
 * Interval coverage and observed energy for a scope, as of a delivery.
 *
 * Expected intervals = meters in scope x hours in the window. Energy is the
 * sum of observed readings only: a missing interval is reported as missing,
 * never filled in, so a total always comes with the coverage it rests on.
 */
export async function getCoverage({ asOf, substationId, feederId }) {
  const { delivery, window } = await resolveAsOf(asOf);
  const params = [delivery.deliveryId, substationId ?? null, feederId ?? null];

  const [meterRows, dayRows] = await Promise.all([
    query(
      `SELECT m.meter_id, m.serial, f.code AS feeder_code,
              count(e.interval_start)        AS observed,
              coalesce(sum(e.energy_wh), 0)  AS energy_wh,
              max(e.interval_start)          AS last_interval
         FROM grid.meter m
         JOIN grid.feeder f USING (feeder_id)
         LEFT JOIN grid.meter_reading_as_of($1) e USING (meter_id)
        WHERE ${SCOPE}
        GROUP BY m.meter_id, f.code
        ORDER BY m.serial`,
      params,
    ),
    query(
      `SELECT to_char(e.interval_start AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
              count(*)          AS observed,
              sum(e.energy_wh)  AS energy_wh
         FROM grid.meter_reading_as_of($1) e
         JOIN grid.meter m USING (meter_id)
         JOIN grid.feeder f USING (feeder_id)
        WHERE ${SCOPE}
        GROUP BY 1`,
      params,
    ),
  ]);

  const meters = meterRows.rows.map((row) => ({
    meterId: row.meter_id,
    serial: row.serial,
    feederCode: row.feeder_code,
    observedIntervals: row.observed,
    expectedIntervals: window.intervalsPerMeter,
    coveragePct: coveragePct(row.observed, window.intervalsPerMeter),
    energyWh: row.energy_wh,
    lastIntervalStart: row.last_interval,
    status: meterStatus(row.observed, window.intervalsPerMeter),
  }));

  const observedIntervals = meters.reduce((sum, m) => sum + m.observedIntervals, 0);
  const expectedIntervals = meters.length * window.intervalsPerMeter;
  const silentMeters = meters.filter((m) => m.status === 'silent').length;

  // One entry per UTC day in the window, including days with no readings.
  // The first and last day may be partial, so count the hours that overlap.
  const byDate = new Map(dayRows.rows.map((row) => [row.date, row]));
  const daily = [];
  const firstDay = Math.floor(window.start.getTime() / DAY_MS) * DAY_MS;
  for (let day = firstDay; day < window.end.getTime(); day += DAY_MS) {
    const hours =
      (Math.min(day + DAY_MS, window.end.getTime()) - Math.max(day, window.start.getTime())) / HOUR_MS;
    const date = new Date(day).toISOString().slice(0, 10);
    const row = byDate.get(date) ?? { observed: 0, energy_wh: 0 };
    const expected = meters.length * hours;
    daily.push({
      date,
      expectedIntervals: expected,
      observedIntervals: row.observed,
      coveragePct: coveragePct(row.observed, expected),
      energyWh: row.energy_wh,
    });
  }

  return {
    asOf: delivery,
    window,
    scope: { substationId: substationId ?? null, feederId: feederId ?? null },
    totals: {
      meters: meters.length,
      metersReporting: meters.length - silentMeters,
      silentMeters,
      expectedIntervals,
      observedIntervals,
      coveragePct: coveragePct(observedIntervals, expectedIntervals),
      energyWh: meters.reduce((sum, m) => sum + m.energyWh, 0),
    },
    daily,
    meters,
  };
}

/**
 * What changed in the reported data between two deliveries: intervals that
 * gained a reading, intervals whose value was corrected, and the effect on
 * observed energy. History is append-only, so nothing is ever removed.
 */
export async function compareDeliveries({ from, to, substationId, feederId }) {
  const [before, after] = await Promise.all([resolveAsOf(from), resolveAsOf(to)]);
  const params = [from, substationId ?? null, feederId ?? null, to];
  const changes = `
      FROM grid.meter_reading_as_of($4) b
      LEFT JOIN grid.meter_reading_as_of($1) a USING (meter_id, interval_start)
      JOIN grid.meter m USING (meter_id)
      JOIN grid.feeder f USING (feeder_id)
     WHERE ${SCOPE}`;
  const measures = `
           count(*) FILTER (WHERE a.meter_id IS NULL)              AS added,
           count(*) FILTER (WHERE a.energy_wh <> b.energy_wh)      AS revised,
           count(*) FILTER (WHERE a.energy_wh = b.energy_wh)       AS unchanged,
           coalesce(sum(a.energy_wh), 0)                           AS energy_from,
           coalesce(sum(b.energy_wh), 0)                           AS energy_to`;

  const [totals, meters] = await Promise.all([
    query(`SELECT ${measures} ${changes}`, params),
    query(
      `SELECT m.meter_id, m.serial, f.code AS feeder_code, ${measures} ${changes}
        GROUP BY m.meter_id, f.code
       HAVING count(*) FILTER (WHERE a.meter_id IS NULL OR a.energy_wh <> b.energy_wh) > 0
        ORDER BY abs(coalesce(sum(b.energy_wh), 0) - coalesce(sum(a.energy_wh), 0)) DESC, m.serial
        LIMIT 10`,
      params,
    ),
  ]);
  const shape = (row) => ({
    intervalsAdded: row.added,
    intervalsRevised: row.revised,
    intervalsUnchanged: row.unchanged,
    energyWhFrom: row.energy_from,
    energyWhTo: row.energy_to,
    energyWhChange: row.energy_to - row.energy_from,
  });
  return {
    from: before.delivery,
    to: after.delivery,
    scope: { substationId: substationId ?? null, feederId: feederId ?? null },
    totals: shape(totals.rows[0]),
    topMeters: meters.rows.map((row) => ({
      meterId: row.meter_id,
      serial: row.serial,
      feederCode: row.feeder_code,
      ...shape(row),
    })),
  };
}

/**
 * Every interval of the window for one meter. `energyWh` is null where there
 * is no reading; `deliveryId` says which delivery the reported value came from.
 */
export async function getMeterIntervals(meterId, { asOf }) {
  const meter = await query(
    `SELECT m.meter_id AS "meterId", m.serial, f.code AS "feederCode"
       FROM grid.meter m JOIN grid.feeder f USING (feeder_id)
      WHERE m.meter_id = $1`,
    [meterId],
  );
  if (!meter.rowCount) throw notFound('Meter');
  const { delivery, window } = await resolveAsOf(asOf);
  const { rows } = await query(
    `SELECT g.interval_start AS "intervalStart", e.energy_wh AS "energyWh", e.delivery_id AS "deliveryId"
       FROM generate_series($3::timestamptz, $4::timestamptz - interval '1 hour', interval '1 hour')
            AS g (interval_start)
       LEFT JOIN grid.meter_reading_as_of($1) e
              ON e.meter_id = $2 AND e.interval_start = g.interval_start
      ORDER BY g.interval_start`,
    [delivery.deliveryId, meterId, window.start, window.end],
  );
  return { meter: meter.rows[0], asOf: delivery, window, intervals: rows };
}
