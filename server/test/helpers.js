import { pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { loadDataset } from '../src/seed/load.js';

const at = (iso) => new Date(iso);

// Monthly peaks for feeder A-101: a clean trend plus season, 36 months.
const season = [0.6, 0.4, -0.2, -0.6, -0.2, 0.5, 0.9, 0.8, 0.1, -0.5, -0.3, 0.3];
const loads = Array.from({ length: 36 }, (_, t) => {
  const year = 2022 + Math.floor(t / 12);
  const peak = 5 + 0.02 * t + season[t % 12];
  return {
    feederCode: 'A-101',
    month: `${year}-${String((t % 12) + 1).padStart(2, '0')}-01`,
    peak_mw: Number(peak.toFixed(3)),
    energy_mwh: Number((peak * 400).toFixed(1)),
  };
});

/**
 * A data set small enough to check by hand. System customers = 4,000.
 *
 * 2025 sustained events: 100 customers x 120 min + 300 x 60 min
 *   CI = 400, CMI = 30,000  ->  SAIFI 0.1, SAIDI 7.5 min, CAIDI 75 min
 * 2024 (same period): 400 customers x 30 min  ->  SAIDI 3.0 min
 * The 3-minute event is momentary and counts toward nothing.
 */
export const fixture = {
  substations: [{ code: 'A', name: 'Alpha', region: 'North' }],
  causes: [
    { cause_code: 'VEG', description: 'Vegetation', category: 'Vegetation' },
    { cause_code: 'EQP', description: 'Equipment', category: 'Equipment' },
  ],
  feeders: [
    { substationCode: 'A', code: 'A-101', voltage_kv: 13.2, customers_served: 1000, rating_mva: 8, circuit_miles: 10, overhead_pct: 80, install_year: 1980 },
    { substationCode: 'A', code: 'A-102', voltage_kv: 13.2, customers_served: 3000, rating_mva: 10, circuit_miles: 12, overhead_pct: 60, install_year: 2005 },
  ],
  loads,
  outages: [
    { feederCode: 'A-102', cause_code: 'EQP', started_at: at('2024-03-05T10:00:00-05:00'), restored_at: at('2024-03-05T10:30:00-05:00'), customers_interrupted: 400, notes: null },
    { feederCode: 'A-101', cause_code: 'VEG', started_at: at('2025-03-10T10:00:00-04:00'), restored_at: at('2025-03-10T12:00:00-04:00'), customers_interrupted: 100, notes: null },
    { feederCode: 'A-102', cause_code: 'EQP', started_at: at('2025-03-11T10:00:00-04:00'), restored_at: at('2025-03-11T11:00:00-04:00'), customers_interrupted: 300, notes: null },
    { feederCode: 'A-101', cause_code: 'VEG', started_at: at('2025-03-12T10:00:00-04:00'), restored_at: at('2025-03-12T10:03:00-04:00'), customers_interrupted: 500, notes: null },
  ],
};

/**
 * Meter fixture: three meters, a six-hour window, two deliveries. Expected
 * intervals = 3 meters x 6 hours = 18.
 *
 *            hour:   0    1    2    3    4    5
 * Delivery 1  M1:  100  200    0  300    .    .     (0 is a real reading)
 *             M2:   50   50    .    .    .    .
 * Delivery 2  M1:                  350  400  500    (hour 3 corrected)
 *             M2:             70
 *             M3 never reports.
 *
 * As of delivery 1: 6 of 18 intervals, 700 Wh.
 * As of delivery 2: 9 of 18 intervals, 1,550 + 170 = 1,720 Wh.
 * Change 1 -> 2: 3 added, 1 revised, 5 unchanged, +1,020 Wh.
 */
const hour = (h) => new Date(Date.UTC(2025, 2, 1, h));
const reading = (serial, h, energy_wh) => ({ serial, interval_start: hour(h), energy_wh });
const meterWindow = { window_start: hour(0), window_end: hour(6) };
fixture.meters = [
  { serial: 'M1', feederCode: 'A-101' },
  { serial: 'M2', feederCode: 'A-101' },
  { serial: 'M3', feederCode: 'A-102' },
];
fixture.deliveries = [
  {
    label: 'First',
    received_at: at('2025-03-02T00:00:00Z'),
    ...meterWindow,
    readings: [
      reading('M1', 0, 100), reading('M1', 1, 200), reading('M1', 2, 0), reading('M1', 3, 300),
      reading('M2', 0, 50), reading('M2', 1, 50),
    ],
  },
  {
    label: 'Second',
    received_at: at('2025-03-04T00:00:00Z'),
    ...meterWindow,
    readings: [reading('M1', 3, 350), reading('M1', 4, 400), reading('M1', 5, 500), reading('M2', 2, 70)],
  },
];

/** Rebuild the test database from scratch and load the fixture. */
export async function resetDb() {
  const { rows } = await pool.query('SELECT current_database() AS name');
  if (!rows[0].name.endsWith('_test')) {
    throw new Error(`Refusing to reset "${rows[0].name}": tests only run on a database ending in _test`);
  }
  await pool.query('DROP SCHEMA IF EXISTS grid CASCADE; DROP TABLE IF EXISTS public.schema_migration');
  await migrate(pool);
  await loadDataset(fixture);
}

export { pool };
