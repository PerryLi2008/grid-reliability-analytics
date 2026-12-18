/**
 * IEEE 1366 distribution reliability indices.
 *
 *   SAIFI = customers interrupted / customers served   (interruptions per customer)
 *   SAIDI = customer-minutes interrupted / customers served   (minutes per customer)
 *   CAIDI = SAIDI / SAIFI   (average minutes to restore an interrupted customer)
 *
 * Inputs are sums over sustained interruptions (longer than 5 minutes).
 */
export function reliabilityIndices({ customersInterrupted, customerMinutes, customersServed }) {
  if (!(customersServed > 0)) {
    throw new RangeError('customersServed must be greater than zero');
  }
  const saifi = customersInterrupted / customersServed;
  const saidi = customerMinutes / customersServed;
  const caidi = customersInterrupted > 0 ? customerMinutes / customersInterrupted : 0;
  return { saifi, saidi, caidi };
}

/**
 * Major Event Day (MED) classification, IEEE 1366 "2.5 beta" method.
 *
 * Daily SAIDI is roughly log-normal. For each reporting year the threshold is
 *
 *   T_MED = exp(alpha + 2.5 * beta)
 *
 * where alpha and beta are the mean and standard deviation of ln(daily SAIDI)
 * over the previous five years (days with zero SAIDI are left out). A day in
 * the reporting year whose SAIDI exceeds T_MED is a major event day, and
 * utilities usually report indices both with and without those days.
 *
 * The first year of a data set has no earlier history, so it is scored against
 * its own year (flagged `basis: 'same-year'`).
 *
 * @param {{date: string, saidi: number}[]} daily  dates as 'YYYY-MM-DD'
 * @returns {{thresholds: object[], majorEventDays: object[]}}
 */
export function classifyMajorEventDays(daily, { lookbackYears = 5 } = {}) {
  const byYear = new Map();
  for (const day of daily) {
    if (!(day.saidi > 0)) continue;
    const year = Number(day.date.slice(0, 4));
    if (!byYear.has(year)) byYear.set(year, []);
    byYear.get(year).push(day);
  }

  const thresholds = [];
  const majorEventDays = [];
  for (const year of [...byYear.keys()].sort()) {
    let basis = 'prior-years';
    let sample = [];
    for (let y = year - lookbackYears; y < year; y += 1) sample.push(...(byYear.get(y) ?? []));
    if (sample.length < 2) {
      basis = 'same-year';
      sample = byYear.get(year);
    }
    if (sample.length < 2) continue;

    const logs = sample.map((d) => Math.log(d.saidi));
    const alpha = logs.reduce((a, b) => a + b, 0) / logs.length;
    const variance = logs.reduce((a, b) => a + (b - alpha) ** 2, 0) / (logs.length - 1);
    const beta = Math.sqrt(variance);
    const tmed = Math.exp(alpha + 2.5 * beta);

    thresholds.push({ year, tmed, alpha, beta, sampleDays: logs.length, basis });
    for (const day of byYear.get(year)) {
      if (day.saidi > tmed) majorEventDays.push({ date: day.date, saidi: day.saidi, tmed });
    }
  }
  return { thresholds, majorEventDays };
}
