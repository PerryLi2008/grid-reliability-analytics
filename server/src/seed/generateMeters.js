/**
 * Synthetic smart-meter interval data: two weeks of hourly readings for a
 * sample of meters, sent in two deliveries.
 *
 * Delivery 1 is what first arrived: scattered missing intervals, a few meters
 * with multi-day communication gaps, and a few meters that sent nothing.
 * Delivery 2 holds only what changed: late-arriving intervals and a small
 * number of corrected values. Some gaps are never filled.
 */

const HOUR_MS = 3_600_000;
export const METER_WINDOW = {
  start: new Date('2026-11-17T00:00:00Z'),
  end: new Date('2026-12-01T00:00:00Z'),
};
export const METERS_PER_FEEDER = 6;

// Share of a home's daily peak by local hour: a morning bump and an evening peak.
const HOURLY_SHAPE = [
  0.42, 0.38, 0.36, 0.35, 0.37, 0.45, 0.6, 0.72, 0.68, 0.6, 0.56, 0.55,
  0.56, 0.55, 0.56, 0.6, 0.7, 0.86, 1.0, 0.98, 0.9, 0.78, 0.62, 0.5,
];

/**
 * @param {{code: string}[]} feeders
 * @param {() => number} random  seeded generator returning [0, 1)
 */
export function generateMeterData(feeders, random) {
  const between = (lo, hi) => lo + (hi - lo) * random();
  const hours = (METER_WINDOW.end - METER_WINDOW.start) / HOUR_MS;

  const meters = [];
  for (const feeder of feeders) {
    for (let n = 1; n <= METERS_PER_FEEDER; n += 1) {
      meters.push({
        serial: `M-${feeder.code.replace('-', '')}-${String(n).padStart(2, '0')}`,
        feederCode: feeder.code,
        peakWh: Math.round(between(900, 4200)),
      });
    }
  }

  // Give a handful of meters a story. Indices are spread across feeders.
  const pickEvery = (step, offset, count) =>
    Array.from({ length: count }, (_, i) => meters[(offset + i * step) % meters.length]);
  const silent = new Set(pickEvery(41, 7, 5));
  const silentRecovered = new Set([...silent].slice(0, 2));
  const gapped = new Map(
    pickEvery(23, 3, 8)
      .filter((meter) => !silent.has(meter))
      .map((meter, i) => {
        const from = Math.floor(between(24, hours - 120));
        return [meter, { from, to: from + Math.floor(between(24, 96)), recovered: i % 3 !== 0 }];
      }),
  );
  // A vacant premise: the meter reports, and what it reports is zero.
  const vacant = meters[11];

  const first = [];
  const second = [];
  for (const meter of meters) {
    for (let h = 0; h < hours; h += 1) {
      const intervalStart = new Date(METER_WINDOW.start.getTime() + h * HOUR_MS);
      const localHour = (intervalStart.getUTCHours() + 19) % 24;
      const energy =
        meter === vacant ? 0 : Math.max(0, Math.round(meter.peakWh * HOURLY_SHAPE[localHour] * between(0.8, 1.2)));
      const reading = { serial: meter.serial, interval_start: intervalStart, energy_wh: energy };

      if (silent.has(meter)) {
        if (silentRecovered.has(meter)) second.push(reading);
        continue;
      }
      const gap = gapped.get(meter);
      if (gap && h >= gap.from && h < gap.to) {
        if (gap.recovered) second.push(reading);
        continue;
      }
      if (random() < 0.03) {
        if (random() < 0.85) second.push(reading);
        continue;
      }
      first.push(reading);
      // A few first-delivery values were estimates that are later corrected.
      if (meter !== vacant && random() < 0.006) {
        second.push({ ...reading, energy_wh: Math.round(energy * between(0.8, 1.2)) + 1 });
      }
    }
  }

  return {
    meters,
    deliveries: [
      { label: 'Initial delivery', received_at: new Date('2026-12-01T06:00:00Z'), readings: first },
      { label: 'Corrected delivery', received_at: new Date('2026-12-03T06:00:00Z'), readings: second },
    ].map((delivery) => ({
      ...delivery,
      window_start: METER_WINDOW.start,
      window_end: METER_WINDOW.end,
    })),
  };
}
