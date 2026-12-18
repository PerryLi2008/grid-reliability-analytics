import { query } from '../db.js';
import { ApiError, invalid, notFound } from '../lib/errors.js';
import { checkOutageRules } from '../lib/outageRules.js';

const SORTABLE = {
  started_at: 'started_at',
  duration_min: 'duration_min',
  customers_interrupted: 'customers_interrupted',
  customer_minutes: 'customer_minutes',
};

const OUTAGE_COLUMNS = `
  o.outage_id AS "outageId", o.feeder_id AS "feederId", o.feeder_code AS "feederCode",
  o.cause_code AS "causeCode", o.started_at AS "startedAt", o.restored_at AS "restoredAt",
  o.customers_interrupted AS "customersInterrupted", o.notes, o.source,
  round(o.duration_min::numeric, 1) AS "durationMin", o.is_sustained AS "isSustained",
  round(o.customer_minutes::numeric, 0) AS "customerMinutes"`;

export async function listOutages({ feederId, causeCode, from, to, sort, order, page, pageSize }) {
  const where = `
    WHERE ($1::int  IS NULL OR o.feeder_id = $1)
      AND ($2::text IS NULL OR o.cause_code = $2)
      AND ($3::date IS NULL OR o.outage_date >= $3)
      AND ($4::date IS NULL OR o.outage_date <= $4)`;
  const filters = [feederId ?? null, causeCode ?? null, from ?? null, to ?? null];
  // `sort` and `order` are checked against a fixed list before they reach the
  // SQL text; every other value travels as a bind parameter.
  const orderBy = `${SORTABLE[sort]} ${order === 'asc' ? 'ASC' : 'DESC'}, outage_id DESC`;

  const [rows, count] = await Promise.all([
    query(
      `SELECT ${OUTAGE_COLUMNS} FROM grid.v_outage o ${where}
        ORDER BY ${orderBy} LIMIT $5 OFFSET $6`,
      [...filters, pageSize, (page - 1) * pageSize],
    ),
    query(`SELECT count(*) AS total FROM grid.v_outage o ${where}`, filters),
  ]);
  return { data: rows.rows, page, pageSize, total: count.rows[0].total };
}

export async function getOutage(outageId) {
  const { rows } = await query(
    `SELECT ${OUTAGE_COLUMNS} FROM grid.v_outage o WHERE o.outage_id = $1`,
    [outageId],
  );
  return rows[0] ?? null;
}

/** Checks that need the database: the feeder and cause exist, and the rules hold. */
async function validate(input) {
  const [feeder, cause] = await Promise.all([
    query('SELECT customers_served FROM grid.feeder WHERE feeder_id = $1', [input.feeder_id]),
    query('SELECT 1 FROM grid.cause_code WHERE cause_code = $1', [input.cause_code]),
  ]);
  const problems = [];
  if (!feeder.rowCount) problems.push({ field: 'feeder_id', message: 'Unknown feeder' });
  if (!cause.rowCount) problems.push({ field: 'cause_code', message: 'Unknown cause code' });
  if (feeder.rowCount) {
    problems.push(
      ...checkOutageRules({
        startedAt: new Date(input.started_at),
        restoredAt: new Date(input.restored_at),
        customersInterrupted: input.customers_interrupted,
        customersServed: feeder.rows[0].customers_served,
      }),
    );
  }
  if (problems.length) throw invalid(problems);
}

/** Turn the unique-constraint error into a 409 the client can explain. */
function rethrowDuplicate(err) {
  if (err.code === '23505') {
    throw new ApiError(409, 'duplicate', 'This feeder already has an outage starting at that time');
  }
  throw err;
}

export async function createOutage(input) {
  await validate(input);
  const { rows } = await query(
    `INSERT INTO grid.outage_event
            (feeder_id, cause_code, started_at, restored_at, customers_interrupted, notes, source)
     VALUES ($1, $2, $3, $4, $5, $6, 'manual')
     RETURNING outage_id`,
    [
      input.feeder_id,
      input.cause_code,
      input.started_at,
      input.restored_at,
      input.customers_interrupted,
      input.notes ?? null,
    ],
  ).catch(rethrowDuplicate);
  return getOutage(rows[0].outage_id);
}

export async function updateOutage(outageId, input) {
  await validate(input);
  const { rowCount } = await query(
    `UPDATE grid.outage_event
        SET feeder_id = $2, cause_code = $3, started_at = $4, restored_at = $5,
            customers_interrupted = $6, notes = $7, updated_at = now()
      WHERE outage_id = $1`,
    [
      outageId,
      input.feeder_id,
      input.cause_code,
      input.started_at,
      input.restored_at,
      input.customers_interrupted,
      input.notes ?? null,
    ],
  ).catch(rethrowDuplicate);
  if (!rowCount) throw notFound('Outage');
  return getOutage(outageId);
}

export async function deleteOutage(outageId) {
  const { rowCount } = await query('DELETE FROM grid.outage_event WHERE outage_id = $1', [outageId]);
  if (!rowCount) throw notFound('Outage');
}

export async function listCauseCodes() {
  const { rows } = await query(
    'SELECT cause_code AS "causeCode", description, category FROM grid.cause_code ORDER BY cause_code',
  );
  return rows;
}
