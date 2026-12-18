import { parse } from 'csv-parse/sync';
import { ApiError } from '../lib/errors.js';
import { ISO_WITH_OFFSET, checkOutageRules } from '../lib/outageRules.js';

export const REQUIRED_COLUMNS = [
  'feeder_code',
  'cause_code',
  'started_at',
  'restored_at',
  'customers_interrupted',
];
export const MAX_ROWS = 5000;

/**
 * Extract: CSV text to an array of row objects keyed by lower-case header.
 * A file that cannot be read at all is a 400; bad rows are handled later.
 */
export function parseOutageCsv(text) {
  let rows;
  try {
    rows = parse(text, {
      bom: true,
      columns: (header) => header.map((name) => name.trim().toLowerCase()),
      skip_empty_lines: true,
      trim: true,
    });
  } catch (err) {
    throw new ApiError(400, 'bad_csv', `CSV could not be parsed: ${err.message}`);
  }
  if (rows.length === 0) throw new ApiError(400, 'bad_csv', 'CSV has no data rows');
  if (rows.length > MAX_ROWS) {
    throw new ApiError(400, 'bad_csv', `CSV has more than ${MAX_ROWS} rows`);
  }
  const missing = REQUIRED_COLUMNS.filter((column) => !(column in rows[0]));
  if (missing.length) {
    throw new ApiError(400, 'bad_csv', `CSV is missing column(s): ${missing.join(', ')}`);
  }
  return rows;
}

/**
 * Transform and validate. Pure function: all reference data comes in through
 * `ref`, so it can be unit-tested without a database.
 *
 * @param {object[]} rows  output of parseOutageCsv
 * @param {object} ref
 * @param {Map<string, {feederId: number, customersServed: number}>} ref.feeders  by feeder code
 * @param {Set<string>} ref.causes        known cause codes
 * @param {Set<string>} ref.existingKeys  `${feederId}|${epochMs}` of events already stored
 * @param {Date} [ref.now]
 * @returns {{valid: object[], rejects: {rowNumber: number, raw: object, reasons: string[]}[]}}
 */
export function validateOutageRows(rows, { feeders, causes, existingKeys, now = new Date() }) {
  const valid = [];
  const rejects = [];
  const seenInFile = new Set();

  rows.forEach((raw, index) => {
    const reasons = [];
    const feederCode = (raw.feeder_code ?? '').toUpperCase();
    const causeCode = (raw.cause_code ?? '').toUpperCase();
    const feeder = feeders.get(feederCode);
    if (!feeder) reasons.push(`Unknown feeder code "${raw.feeder_code}"`);
    if (!causes.has(causeCode)) reasons.push(`Unknown cause code "${raw.cause_code}"`);

    const times = {};
    for (const field of ['started_at', 'restored_at']) {
      const value = raw[field] ?? '';
      const parsed = ISO_WITH_OFFSET.test(value) ? new Date(value) : null;
      if (!parsed || Number.isNaN(parsed.getTime())) {
        reasons.push(`${field} must be ISO 8601 with a UTC offset, e.g. 2026-12-01T14:05:00-05:00`);
      } else {
        times[field] = parsed;
      }
    }

    const customers = /^\d+$/.test(raw.customers_interrupted ?? '')
      ? Number(raw.customers_interrupted)
      : NaN;
    if (!(customers >= 1)) reasons.push('customers_interrupted must be a whole number of 1 or more');

    if (feeder && times.started_at && times.restored_at && customers >= 1) {
      reasons.push(
        ...checkOutageRules({
          startedAt: times.started_at,
          restoredAt: times.restored_at,
          customersInterrupted: customers,
          customersServed: feeder.customersServed,
          now,
        }).map((problem) => problem.message),
      );
    }

    if (feeder && times.started_at) {
      const key = `${feeder.feederId}|${times.started_at.getTime()}`;
      if (existingKeys.has(key)) reasons.push('Duplicate: this outage is already loaded');
      else if (seenInFile.has(key)) reasons.push('Duplicate: same feeder and start time earlier in the file');
      seenInFile.add(key);
    }

    // Row numbers match what a person sees in a spreadsheet: header is row 1.
    const rowNumber = index + 2;
    if (reasons.length) {
      rejects.push({ rowNumber, raw, reasons });
    } else {
      valid.push({
        rowNumber,
        feederId: feeder.feederId,
        causeCode,
        startedAt: times.started_at,
        restoredAt: times.restored_at,
        customersInterrupted: customers,
        notes: raw.notes || null,
      });
    }
  });
  return { valid, rejects };
}
