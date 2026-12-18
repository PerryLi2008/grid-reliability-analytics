import { query } from '../db.js';
import { classifyMajorEventDays, reliabilityIndices } from '../modeling/reliabilityIndices.js';

/** Extent of the data, used to pick default reporting periods. */
export async function getMeta() {
  const { rows } = await query(`
    SELECT (SELECT min(outage_date) FROM grid.v_outage)       AS data_from,
           (SELECT max(outage_date) FROM grid.v_outage)       AS data_through,
           (SELECT count(*) FROM grid.feeder)                 AS feeder_count,
           (SELECT sum(customers_served) FROM grid.feeder)    AS customers_served,
           (SELECT max(month) FROM grid.feeder_load_monthly)  AS load_through`);
  const meta = rows[0];
  const years = [];
  if (meta.data_from) {
    const first = Number(meta.data_from.slice(0, 4));
    const last = Number(meta.data_through.slice(0, 4));
    for (let y = last; y >= first; y -= 1) years.push(y);
  }
  return {
    dataFrom: meta.data_from,
    dataThrough: meta.data_through,
    loadThrough: meta.load_through,
    years,
    feederCount: meta.feeder_count,
    customersServed: meta.customers_served ?? 0,
    timeZone: 'America/New_York',
  };
}

/** Same calendar day one year earlier (Feb 29 falls back to Feb 28). */
function yearBefore(date) {
  const shifted = `${Number(date.slice(0, 4)) - 1}${date.slice(4)}`;
  return shifted.endsWith('-02-29') ? `${shifted.slice(0, 4)}-02-28` : shifted;
}

/**
 * Reporting period for a year. The latest year usually stops part-way through,
 * so the comparison period is cut at the same calendar day of the year before.
 */
export function periodFor(year, dataThrough) {
  const yearEnd = `${year}-12-31`;
  const to = dataThrough && dataThrough < yearEnd ? dataThrough : yearEnd;
  const from = `${year}-01-01`;
  return {
    from,
    to,
    isPartial: to !== yearEnd,
    prior: { from: yearBefore(from), to: yearBefore(to) },
  };
}

/** Major event days for the whole system, with the threshold used per year. */
export async function getMajorEventDays() {
  const { rows } = await query(`
    SELECT outage_date AS date,
           sum(customer_minutes) / (SELECT sum(customers_served) FROM grid.feeder) AS saidi
      FROM grid.v_outage
     WHERE is_sustained
     GROUP BY outage_date
     ORDER BY outage_date`);
  return classifyMajorEventDays(rows);
}

async function excludedDates(excludeMed) {
  if (!excludeMed) return [];
  return (await getMajorEventDays()).majorEventDays.map((d) => d.date);
}

async function totals({ from, to }, excluded) {
  const { rows } = await query(
    `SELECT coalesce(sum(customers_interrupted), 0) AS ci,
            coalesce(sum(customer_minutes), 0)      AS cmi,
            count(*)                                AS events
       FROM grid.v_outage
      WHERE is_sustained
        AND outage_date BETWEEN $1 AND $2
        AND NOT (outage_date = ANY($3::date[]))`,
    [from, to, excluded],
  );
  return rows[0];
}

const toIndices = (row, customersServed) => ({
  ...reliabilityIndices({
    customersInterrupted: row.ci,
    customerMinutes: row.cmi,
    customersServed,
  }),
  events: row.events,
});

/** System indices for a year next to the same period one year earlier. */
export async function getSummary({ year, excludeMed }) {
  const meta = await getMeta();
  const reportYear = year ?? meta.years[0];
  const period = periodFor(reportYear, meta.dataThrough);
  const med = await getMajorEventDays();
  const excluded = excludeMed ? med.majorEventDays.map((d) => d.date) : [];
  const [current, prior] = await Promise.all([
    totals(period, excluded),
    totals(period.prior, excluded),
  ]);
  const inPeriod = (p) => med.majorEventDays.filter((d) => d.date >= p.from && d.date <= p.to).length;
  return {
    year: reportYear,
    period,
    excludeMed,
    customersServed: meta.customersServed,
    current: { ...toIndices(current, meta.customersServed), majorEventDays: inPeriod(period) },
    prior: { ...toIndices(prior, meta.customersServed), majorEventDays: inPeriod(period.prior) },
  };
}

/** Indices by calendar month, for the system or for one feeder. */
export async function getMonthly({ year, feederId, excludeMed }) {
  const meta = await getMeta();
  const reportYear = year ?? meta.years[0];
  const period = periodFor(reportYear, meta.dataThrough);
  const excluded = await excludedDates(excludeMed);

  let customersServed = meta.customersServed;
  if (feederId) {
    const feeder = await query('SELECT customers_served FROM grid.feeder WHERE feeder_id = $1', [feederId]);
    if (!feeder.rowCount) return null;
    customersServed = feeder.rows[0].customers_served;
  }

  const { rows } = await query(
    `SELECT to_char(outage_date, 'YYYY-MM')   AS month,
            sum(customers_interrupted)        AS ci,
            sum(customer_minutes)             AS cmi,
            count(*)                          AS events
       FROM grid.v_outage
      WHERE is_sustained
        AND outage_date BETWEEN $1 AND $2
        AND ($3::int IS NULL OR feeder_id = $3)
        AND NOT (outage_date = ANY($4::date[]))
      GROUP BY 1`,
    [period.from, period.to, feederId ?? null, excluded],
  );
  const byMonth = new Map(rows.map((row) => [row.month, row]));

  // Emit every month of the period, so a quiet month shows as zero, not a gap.
  const months = [];
  const lastMonth = Number(period.to.slice(5, 7));
  for (let m = 1; m <= lastMonth; m += 1) {
    const month = `${reportYear}-${String(m).padStart(2, '0')}`;
    const row = byMonth.get(month) ?? { ci: 0, cmi: 0, events: 0 };
    months.push({ month, ...toIndices(row, customersServed) });
  }
  return { year: reportYear, period, excludeMed, customersServed, months };
}

/** Contribution of each cause to system SAIDI, largest first. */
export async function getByCause({ year, excludeMed }) {
  const meta = await getMeta();
  const reportYear = year ?? meta.years[0];
  const period = periodFor(reportYear, meta.dataThrough);
  const excluded = await excludedDates(excludeMed);
  const { rows } = await query(
    `SELECT c.cause_code, c.description, c.category,
            count(o.outage_id)                         AS events,
            coalesce(sum(o.customers_interrupted), 0)  AS ci,
            coalesce(sum(o.customer_minutes), 0)       AS cmi
       FROM grid.cause_code c
       LEFT JOIN grid.v_outage o
              ON o.cause_code = c.cause_code
             AND o.is_sustained
             AND o.outage_date BETWEEN $1 AND $2
             AND NOT (o.outage_date = ANY($3::date[]))
      GROUP BY c.cause_code
      ORDER BY cmi DESC, c.cause_code`,
    [period.from, period.to, excluded],
  );
  const totalCmi = rows.reduce((sum, row) => sum + row.cmi, 0);
  return {
    year: reportYear,
    period,
    excludeMed,
    causes: rows.map((row) => ({
      causeCode: row.cause_code,
      description: row.description,
      category: row.category,
      events: row.events,
      saidi: row.cmi / meta.customersServed,
      sharePct: totalCmi > 0 ? (100 * row.cmi) / totalCmi : 0,
    })),
  };
}

/**
 * Indices per feeder. SAIDI, SAIFI and CAIDI are on the feeder's own customer
 * count; `systemSaidi` is the feeder's contribution to the system figure.
 */
export async function getByFeeder({ year, excludeMed }) {
  const meta = await getMeta();
  const reportYear = year ?? meta.years[0];
  const period = periodFor(reportYear, meta.dataThrough);
  const excluded = await excludedDates(excludeMed);
  const { rows } = await query(
    `SELECT f.feeder_id, f.code, f.customers_served, f.circuit_miles,
            s.name AS substation_name,
            count(o.outage_id)                         AS events,
            coalesce(sum(o.customers_interrupted), 0)  AS ci,
            coalesce(sum(o.customer_minutes), 0)       AS cmi
       FROM grid.feeder f
       JOIN grid.substation s USING (substation_id)
       LEFT JOIN grid.v_outage o
              ON o.feeder_id = f.feeder_id
             AND o.is_sustained
             AND o.outage_date BETWEEN $1 AND $2
             AND NOT (o.outage_date = ANY($3::date[]))
      GROUP BY f.feeder_id, s.name
      ORDER BY f.code`,
    [period.from, period.to, excluded],
  );
  return {
    year: reportYear,
    period,
    excludeMed,
    feeders: rows.map((row) => ({
      feederId: row.feeder_id,
      code: row.code,
      substationName: row.substation_name,
      customersServed: row.customers_served,
      circuitMiles: row.circuit_miles,
      ...toIndices(row, row.customers_served),
      systemSaidi: row.cmi / meta.customersServed,
    })),
  };
}
