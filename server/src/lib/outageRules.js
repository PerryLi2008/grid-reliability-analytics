/**
 * Business rules for one outage record. The REST API and the CSV import both
 * call this, so a record is judged the same way whichever door it comes in.
 */

/** ISO 8601 date-time that states its UTC offset, e.g. 2026-12-01T14:05:00-05:00. */
export const ISO_WITH_OFFSET =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

export const MAX_DURATION_DAYS = 30;

/**
 * @returns {{field: string, message: string}[]}  empty when the record is valid
 */
export function checkOutageRules({
  startedAt,
  restoredAt,
  customersInterrupted,
  customersServed,
  now = new Date(),
}) {
  const problems = [];
  if (restoredAt <= startedAt) {
    problems.push({ field: 'restored_at', message: 'Restoration must be after the start time' });
  } else if (restoredAt - startedAt > MAX_DURATION_DAYS * 86_400_000) {
    problems.push({
      field: 'restored_at',
      message: `Duration is longer than ${MAX_DURATION_DAYS} days`,
    });
  }
  if (restoredAt > now) {
    problems.push({ field: 'restored_at', message: 'Restoration time is in the future' });
  }
  if (customersInterrupted > customersServed) {
    problems.push({
      field: 'customers_interrupted',
      message: `Feeder serves only ${customersServed} customers`,
    });
  }
  return problems;
}
