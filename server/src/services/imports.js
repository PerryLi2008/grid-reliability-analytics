import { query, withTransaction } from '../db.js';
import { parseOutageCsv, validateOutageRows } from '../etl/outageCsv.js';
import { notFound } from '../lib/errors.js';

/** Reference data the validator needs, fetched once per import. */
async function loadReferenceData() {
  const [feeders, causes, existing] = await Promise.all([
    query('SELECT feeder_id, code, customers_served FROM grid.feeder'),
    query('SELECT cause_code FROM grid.cause_code'),
    query('SELECT feeder_id, started_at FROM grid.outage_event'),
  ]);
  return {
    feeders: new Map(
      feeders.rows.map((f) => [f.code, { feederId: f.feeder_id, customersServed: f.customers_served }]),
    ),
    causes: new Set(causes.rows.map((c) => c.cause_code)),
    existingKeys: new Set(existing.rows.map((o) => `${o.feeder_id}|${o.started_at.getTime()}`)),
  };
}

/**
 * Extract, validate and (unless `dryRun`) load a CSV of outage events.
 *
 * Valid rows, the batch record and the rejected rows are written in one
 * transaction, so a failed load leaves nothing behind. Re-sending a file is
 * safe: rows already stored come back as duplicates and nothing is loaded twice.
 */
export async function importOutages({ filename, csv, dryRun }) {
  const rows = parseOutageCsv(csv);
  const { valid, rejects } = validateOutageRows(rows, await loadReferenceData());
  const result = {
    dryRun,
    filename,
    importBatchId: null,
    rowsTotal: rows.length,
    rowsLoaded: dryRun ? 0 : valid.length,
    rowsValid: valid.length,
    rowsRejected: rejects.length,
    rejects,
  };
  if (dryRun) return result;

  result.importBatchId = await withTransaction(async (client) => {
    const batch = await client.query(
      `INSERT INTO grid.import_batch (filename, rows_total, rows_loaded, rows_rejected)
       VALUES ($1, $2, $3, $4) RETURNING import_batch_id`,
      [filename, rows.length, valid.length, rejects.length],
    );
    const batchId = batch.rows[0].import_batch_id;
    await client.query(
      `INSERT INTO grid.outage_event
              (feeder_id, cause_code, started_at, restored_at, customers_interrupted, notes,
               source, import_batch_id)
       SELECT u.*, 'import', $7
         FROM unnest($1::int[], $2::text[], $3::timestamptz[], $4::timestamptz[], $5::int[], $6::text[]) u`,
      [
        valid.map((v) => v.feederId),
        valid.map((v) => v.causeCode),
        valid.map((v) => v.startedAt),
        valid.map((v) => v.restoredAt),
        valid.map((v) => v.customersInterrupted),
        valid.map((v) => v.notes),
        batchId,
      ],
    );
    await client.query(
      `INSERT INTO grid.import_reject (import_batch_id, row_number, raw, reasons)
       SELECT $1, u.row_number, u.raw, ARRAY(SELECT jsonb_array_elements_text(u.reasons))
         FROM unnest($2::int[], $3::jsonb[], $4::jsonb[]) AS u (row_number, raw, reasons)`,
      [
        batchId,
        rejects.map((r) => r.rowNumber),
        rejects.map((r) => JSON.stringify(r.raw)),
        rejects.map((r) => JSON.stringify(r.reasons)),
      ],
    );
    return batchId;
  });
  return result;
}

export async function listImportBatches() {
  const { rows } = await query(`
    SELECT import_batch_id AS "importBatchId", filename, received_at AS "receivedAt",
           rows_total AS "rowsTotal", rows_loaded AS "rowsLoaded", rows_rejected AS "rowsRejected"
      FROM grid.import_batch
     ORDER BY import_batch_id DESC
     LIMIT 50`);
  return rows;
}

export async function listRejects(importBatchId) {
  const batch = await query('SELECT 1 FROM grid.import_batch WHERE import_batch_id = $1', [importBatchId]);
  if (!batch.rowCount) throw notFound('Import batch');
  const { rows } = await query(
    `SELECT row_number AS "rowNumber", raw, reasons
       FROM grid.import_reject
      WHERE import_batch_id = $1
      ORDER BY row_number`,
    [importBatchId],
  );
  return rows;
}
