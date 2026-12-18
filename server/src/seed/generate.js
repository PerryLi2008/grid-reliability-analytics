/**
 * Synthetic data generator. Everything here is invented: the substations,
 * feeders, outages and loads describe no real utility. A seeded random number
 * generator makes every run produce the same data set.
 */
import { generateMeterData } from './generateMeters.js';

export const FIRST_MONTH = { year: 2022, month: 1 };
export const LAST_MONTH = { year: 2026, month: 11 };

export const SUBSTATIONS = [
  { code: 'CDR', name: 'Cedar Run', region: 'North', voltageKv: 13.2, overhead: [70, 95] },
  { code: 'MLB', name: 'Millbrook', region: 'North', voltageKv: 34.5, overhead: [75, 98] },
  { code: 'STP', name: 'Stony Point', region: 'Central', voltageKv: 13.2, overhead: [55, 85] },
  { code: 'OKH', name: 'Oak Hollow', region: 'Central', voltageKv: 13.2, overhead: [60, 90] },
  { code: 'HBV', name: 'Harbor View', region: 'East', voltageKv: 13.2, overhead: [30, 60] },
  { code: 'PNR', name: 'Pine Ridge', region: 'West', voltageKv: 34.5, overhead: [80, 98] },
];

export const CAUSES = [
  { cause_code: 'VEG', description: 'Tree or vegetation contact', category: 'Vegetation', weight: 0.28, medianMin: 95 },
  { cause_code: 'EQP', description: 'Equipment failure', category: 'Equipment', weight: 0.22, medianMin: 110 },
  { cause_code: 'WTH', description: 'Weather (wind, lightning, ice)', category: 'Weather', weight: 0.18, medianMin: 100 },
  { cause_code: 'ANM', description: 'Animal contact', category: 'Animal', weight: 0.12, medianMin: 55 },
  { cause_code: 'PLN', description: 'Planned work', category: 'Planned', weight: 0.08, medianMin: 120 },
  { cause_code: 'PUB', description: 'Public damage (vehicle, dig-in)', category: 'Public', weight: 0.07, medianMin: 130 },
  { cause_code: 'UNK', description: 'Unknown', category: 'Unknown', weight: 0.05, medianMin: 60 },
];

/** Storm days: `severity` scales how many feeders are hit and for how long. */
const STORMS = [
  { date: [2022, 1, 16], severity: 0.8 },
  { date: [2022, 7, 12], severity: 0.45 },
  { date: [2023, 4, 1], severity: 0.3 },
  { date: [2023, 8, 7], severity: 0.9 },
  { date: [2024, 1, 9], severity: 0.6 },
  { date: [2024, 9, 27], severity: 1.0 },
  { date: [2025, 2, 12], severity: 0.7 },
  { date: [2025, 6, 19], severity: 0.4 },
  { date: [2026, 3, 5], severity: 0.5 },
  { date: [2026, 8, 20], severity: 0.85 },
];

// Summer-peaking load shape with a smaller winter peak (index 0 = January).
const LOAD_SHAPE = [0.92, 0.88, 0.8, 0.74, 0.8, 0.93, 1.0, 0.98, 0.88, 0.76, 0.8, 0.9];
// Outages cluster in the summer thunderstorm months.
const OUTAGE_SHAPE = [0.9, 0.85, 0.9, 0.95, 1.0, 1.25, 1.4, 1.3, 1.0, 0.85, 0.8, 0.8];

/** Small, fast seeded generator (mulberry32). Returns a function giving [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function helpers(random) {
  const between = (lo, hi) => lo + (hi - lo) * random();
  const int = (lo, hi) => Math.floor(between(lo, hi + 1));
  const pick = (items) => items[Math.floor(random() * items.length)];
  const normal = () => {
    const u = 1 - random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
  };
  const logNormal = (median, sigma) => median * Math.exp(sigma * normal());
  const poisson = (lambda) => {
    const limit = Math.exp(-lambda);
    let k = 0;
    let p = 1;
    do {
      k += 1;
      p *= random();
    } while (p > limit);
    return k - 1;
  };
  const weighted = (items) => {
    let r = random() * items.reduce((sum, item) => sum + item.weight, 0);
    for (const item of items) {
      r -= item.weight;
      if (r <= 0) return item;
    }
    return items[items.length - 1];
  };
  return { between, int, pick, normal, logNormal, poisson, weighted };
}

function* months() {
  let { year, month } = FIRST_MONTH;
  while (year < LAST_MONTH.year || (year === LAST_MONTH.year && month <= LAST_MONTH.month)) {
    yield { year, month };
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
}

/**
 * How much more often a feeder's equipment fails as it ages: nothing changes
 * for the first 38 years, then the rate climbs to 2.5 times by year 42 and
 * stays there. This threshold is the non-linear effect the outage-risk model
 * is expected to find.
 */
export const agingFactor = (ageYears) => 1 + 1.5 * Math.min(1, Math.max(0, (ageYears - 38) / 4));

/** Routine (non-storm) outages per year from line exposure alone. */
function exposureRate(feeder) {
  const overheadMiles = (feeder.circuit_miles * feeder.overhead_pct) / 100;
  const undergroundMiles = feeder.circuit_miles - overheadMiles;
  return 1.5 + 0.3 * overheadMiles + 0.05 * undergroundMiles;
}

const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const round = (value, digits) => Number(value.toFixed(digits));

/**
 * A timestamp for a local (US Eastern) wall-clock hour. Adding five hours
 * gives UTC in winter and one hour later in summer; keeping the local hour at
 * 22 or below means the event stays on the intended local calendar day in
 * both cases.
 */
const localTime = (year, month, day, hour, minute) =>
  new Date(Date.UTC(year, month - 1, day, hour + 5, minute));

export function generate(seed = 42) {
  const random = mulberry32(seed);
  const r = helpers(random);

  const feeders = [];
  for (const sub of SUBSTATIONS) {
    for (let n = 1; n <= 6; n += 1) {
      const highVoltage = sub.voltageKv > 20;
      // Two feeders per substation are loaded hard and growing fast, so the
      // capacity screen has something to find.
      const hot = n === 2 || n === 5;
      feeders.push({
        code: `${sub.code}-${100 + n}`,
        substationCode: sub.code,
        voltage_kv: sub.voltageKv,
        customers_served: Math.round(r.between(500, highVoltage ? 3200 : 2400) / 10) * 10,
        rating_mva: r.pick(highVoltage ? [20, 25, 30] : [8, 10, 12]),
        circuit_miles: round(r.between(5, highVoltage ? 38 : 24), 1),
        overhead_pct: round(r.between(...sub.overhead), 0),
        utilization: hot ? r.between(0.68, 0.74) : r.between(0.42, 0.66),
        growth: hot ? r.between(0.04, 0.055) : r.between(0.003, 0.03),
        loadFactor: r.between(0.48, 0.6),
      });
    }
  }

  // Risk attributes are drawn from a second random stream, so adding them
  // leaves every draw of the main stream (loads, outage times, meters) as it
  // was. `frailty` stands for everything about a feeder that no column
  // records; it is noise as far as a model is concerned.
  const risk = helpers(mulberry32(seed + 1000));
  for (const feeder of feeders) {
    feeder.install_year = risk.int(1968, 2012);
    feeder.frailty = risk.logNormal(1, 0.2);
  }

  const loads = [];
  const outages = [];
  const outageKey = (feederCode, startedAt) => `${feederCode}|${startedAt.getTime()}`;
  const usedKeys = new Set();
  const addOutage = (outage) => {
    const key = outageKey(outage.feederCode, outage.started_at);
    if (usedKeys.has(key)) return;
    usedKeys.add(key);
    outages.push(outage);
  };

  let t = 0;
  for (const { year, month } of months()) {
    const days = daysInMonth(year, month);
    for (const feeder of feeders) {
      const ratingMw = feeder.rating_mva * 0.95;
      const peak =
        ratingMw *
        feeder.utilization *
        (1 + feeder.growth) ** (t / 12) *
        LOAD_SHAPE[month - 1] *
        (1 + 0.02 * r.normal());
      loads.push({
        feederCode: feeder.code,
        month: `${year}-${String(month).padStart(2, '0')}-01`,
        peak_mw: round(peak, 3),
        energy_mwh: round(peak * days * 24 * feeder.loadFactor, 1),
      });

      const count = r.poisson((exposureRate(feeder) / 12) * OUTAGE_SHAPE[month - 1]);
      for (let i = 0; i < count; i += 1) {
        const cause = r.weighted(CAUSES);
        const momentary = random() < 0.08;
        const minutes = momentary ? r.between(0.5, 4.5) : Math.max(6, r.logNormal(cause.medianMin, 0.75));
        const scope = random();
        const share =
          scope < 0.7 ? r.between(0.02, 0.1) : scope < 0.94 ? r.between(0.15, 0.45) : 1;
        const started = localTime(year, month, r.int(1, days), r.int(0, 22), r.int(0, 59));
        addOutage({
          feederCode: feeder.code,
          cause_code: cause.cause_code,
          started_at: started,
          restored_at: new Date(started.getTime() + Math.round(minutes * 60) * 1000),
          customers_interrupted: Math.max(1, Math.round(feeder.customers_served * share)),
          notes: null,
          routine: { year, share },
        });
      }
    }
    t += 1;
  }

  for (const storm of STORMS) {
    const [year, month, day] = storm.date;
    for (const feeder of feeders) {
      const exposure = 0.3 + (0.5 * feeder.overhead_pct) / 100;
      if (random() > exposure * (0.4 + 0.6 * storm.severity)) continue;
      const events = r.int(1, storm.severity > 0.7 ? 3 : 2);
      for (let i = 0; i < events; i += 1) {
        const minutes = Math.max(30, r.logNormal(150 + 500 * storm.severity, 0.6));
        const started = localTime(year, month, day, r.int(6, 20), r.int(0, 59));
        addOutage({
          feederCode: feeder.code,
          cause_code: 'WTH',
          started_at: started,
          restored_at: new Date(started.getTime() + Math.round(minutes) * 60 * 1000),
          customers_interrupted: Math.max(
            1,
            Math.round(feeder.customers_served * r.between(0.1, 0.25 + 0.45 * storm.severity)),
          ),
          notes: 'Storm restoration',
        });
      }
    }
  }

  // The loop above fixes how many routine outages the system has and when.
  // Which feeder each one lands on is drawn here, in proportion to the
  // feeder's exposure, its equipment age in that year and its frailty. Old
  // feeders take a larger share and young ones a smaller share, and the total
  // number of outages stays what it was. Storm outages keep their feeder.
  const taken = new Set(outages.filter((o) => !o.routine).map((o) => outageKey(o.feederCode, o.started_at)));
  const weightsByYear = new Map();
  const weightsFor = (year) => {
    if (!weightsByYear.has(year)) {
      weightsByYear.set(
        year,
        feeders.map((feeder) => ({
          feeder,
          weight: exposureRate(feeder) * agingFactor(year - feeder.install_year) * feeder.frailty,
        })),
      );
    }
    return weightsByYear.get(year);
  };
  for (const outage of outages) {
    if (!outage.routine) continue;
    const { year, share } = outage.routine;
    delete outage.routine;
    let feeder;
    do {
      ({ feeder } = risk.weighted(weightsFor(year)));
    } while (taken.has(outageKey(feeder.code, outage.started_at)));
    taken.add(outageKey(feeder.code, outage.started_at));
    outage.feederCode = feeder.code;
    outage.customers_interrupted = Math.max(1, Math.round(feeder.customers_served * share));
  }

  outages.sort((a, b) => a.started_at - b.started_at);
  const { meters, deliveries } = generateMeterData(feeders, random);
  return { substations: SUBSTATIONS, causes: CAUSES, feeders, loads, outages, meters, deliveries };
}
