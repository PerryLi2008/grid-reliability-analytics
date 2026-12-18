import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool, resetDb } from './helpers.js';

const app = createApp();
const api = () => request(app);
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

before(resetDb);
after(() => pool.end());

describe('reliability endpoints', () => {
  it('GET /api/health', async () => {
    const res = await api().get('/api/health').expect(200);
    assert.deepEqual(res.body, { status: 'ok' });
  });

  it('GET /api/meta describes the extent of the data', async () => {
    const { body } = await api().get('/api/meta').expect(200);
    assert.equal(body.dataThrough, '2025-03-12');
    assert.equal(body.customersServed, 4000);
    assert.deepEqual(body.years, [2025, 2024]);
  });

  it('summary matches the hand calculation and compares like periods', async () => {
    const { body } = await api().get('/api/reliability/summary').expect(200);
    assert.equal(body.year, 2025);
    assert.deepEqual(body.period, {
      from: '2025-01-01',
      to: '2025-03-12',
      isPartial: true,
      prior: { from: '2024-01-01', to: '2024-03-12' },
    });
    close(body.current.saifi, 0.1);
    close(body.current.saidi, 7.5);
    close(body.current.caidi, 75);
    assert.equal(body.current.events, 2);
    close(body.prior.saidi, 3);
  });

  it('monthly fills quiet months with zeros and can scope to one feeder', async () => {
    const system = await api().get('/api/reliability/monthly?year=2025').expect(200);
    assert.deepEqual(system.body.months.map((m) => m.month), ['2025-01', '2025-02', '2025-03']);
    assert.equal(system.body.months[0].saidi, 0);
    close(system.body.months[2].saidi, 7.5);

    const feeder = await api().get('/api/reliability/monthly?year=2025&feeder_id=1').expect(200);
    assert.equal(feeder.body.customersServed, 1000);
    close(feeder.body.months[2].saidi, 12);
    await api().get('/api/reliability/monthly?feeder_id=999').expect(404);
  });

  it('causes are ranked by their share of SAIDI', async () => {
    const { body } = await api().get('/api/reliability/causes?year=2025').expect(200);
    assert.deepEqual(body.causes.map((c) => c.causeCode), ['EQP', 'VEG']);
    close(body.causes[0].sharePct, 60);
    close(body.causes[0].saidi + body.causes[1].saidi, 7.5);
  });

  it('feeder indices use the feeder customer count', async () => {
    const { body } = await api().get('/api/reliability/feeders?year=2025').expect(200);
    const a101 = body.feeders.find((f) => f.code === 'A-101');
    close(a101.saidi, 12);
    close(a101.systemSaidi, 3);
  });

  it('rejects a malformed query with field-level details', async () => {
    const { body } = await api().get('/api/reliability/summary?year=abc').expect(422);
    assert.equal(body.error.code, 'validation_error');
    assert.equal(body.error.details[0].field, 'year');
  });
});

describe('feeders and forecast', () => {
  it('lists feeders with rating and loading', async () => {
    const { body } = await api().get('/api/feeders').expect(200);
    assert.equal(body.length, 2);
    close(body[0].ratingMw, 7.6);
    assert.ok(body[0].loadingPct > 0);
    assert.equal(body[1].annualPeakMw, null);
  });

  it('forecasts the requested horizon and applies a what-if', async () => {
    const { body } = await api()
      .get('/api/feeders/1/forecast?horizon=12&added_mw=2&start_month=2025-07')
      .expect(200);
    assert.equal(body.history.length, 36);
    assert.equal(body.forecast.length, 12);
    assert.equal(body.forecast[0].month, '2025-01');
    assert.equal(body.forecast[5].scenarioMw, body.forecast[5].peakMw);
    close(body.forecast[6].scenarioMw - body.forecast[6].peakMw, 2);
    assert.equal(body.capacity.scenario.overloadMonth, '2025-07');
    assert.equal(body.capacity.baseline.overloadMonth, null);
    assert.ok(body.backtest.mapeModel < body.backtest.mapeSeasonalNaive);
  });

  it('explains why a feeder without history cannot be forecast', async () => {
    const { body } = await api().get('/api/feeders/2/forecast').expect(422);
    assert.equal(body.error.code, 'insufficient_history');
    await api().get('/api/feeders/999/forecast').expect(404);
  });

  it('explains why outage risk cannot be modeled on a short history', async () => {
    // The fixture's outages span 13 months; the model needs 36.
    const { body } = await api().get('/api/risk/feeders').expect(422);
    assert.equal(body.error.code, 'insufficient_history');
  });
});

describe('outage CRUD', () => {
  const outage = {
    feeder_id: 1,
    cause_code: 'VEG',
    started_at: '2025-02-01T08:00:00-05:00',
    restored_at: '2025-02-01T09:30:00-05:00',
    customers_interrupted: 50,
    notes: 'Limb on primary',
  };
  let outageId;

  it('creates an outage and returns derived measures', async () => {
    const res = await api().post('/api/outages').send(outage).expect(201);
    outageId = res.body.outageId;
    assert.equal(res.headers.location, `/api/outages/${outageId}`);
    assert.equal(res.body.durationMin, 90);
    assert.equal(res.body.customerMinutes, 4500);
    assert.equal(res.body.source, 'manual');
  });

  it('refuses a second outage on the same feeder at the same start', async () => {
    const { body } = await api().post('/api/outages').send(outage).expect(409);
    assert.equal(body.error.code, 'duplicate');
  });

  it('validates shape and business rules', async () => {
    const shape = await api().post('/api/outages').send({ ...outage, started_at: 'yesterday' }).expect(422);
    assert.equal(shape.body.error.details[0].field, 'started_at');

    const rules = await api()
      .post('/api/outages')
      .send({ ...outage, feeder_id: 1, restored_at: '2025-02-01T07:00:00-05:00', customers_interrupted: 5000 })
      .expect(422);
    assert.deepEqual(rules.body.error.details.map((d) => d.field), ['restored_at', 'customers_interrupted']);

    const refs = await api().post('/api/outages').send({ ...outage, feeder_id: 77, cause_code: 'NOPE' }).expect(422);
    assert.deepEqual(refs.body.error.details.map((d) => d.field), ['feeder_id', 'cause_code']);
  });

  it('lists with filters, sorting and paging', async () => {
    const { body } = await api()
      .get('/api/outages?feeder_id=1&from=2025-01-01&sort=duration_min&order=desc&page_size=2')
      .expect(200);
    assert.equal(body.total, 3);
    assert.equal(body.data.length, 2);
    assert.deepEqual(body.data.map((o) => o.durationMin), [120, 90]);
  });

  it('updates and deletes', async () => {
    const updated = await api()
      .put(`/api/outages/${outageId}`)
      .send({ ...outage, customers_interrupted: 80, notes: null })
      .expect(200);
    assert.equal(updated.body.customersInterrupted, 80);
    assert.equal(updated.body.notes, null);

    await api().delete(`/api/outages/${outageId}`).expect(204);
    await api().get(`/api/outages/${outageId}`).expect(404);
    await api().delete(`/api/outages/${outageId}`).expect(404);
  });
});

describe('CSV import', () => {
  const csv = [
    'feeder_code,cause_code,started_at,restored_at,customers_interrupted,notes',
    'A-101,VEG,2025-01-10T08:00:00-05:00,2025-01-10T09:00:00-05:00,40,',
    'A-102,EQP,2025-01-11T08:00:00-05:00,2025-01-11T10:00:00-05:00,200,Failed cutout',
    'A-999,EQP,2025-01-12T08:00:00-05:00,2025-01-12T10:00:00-05:00,200,',
  ].join('\n');

  it('dry run validates without writing', async () => {
    const { body } = await api()
      .post('/api/imports/outages')
      .send({ filename: 'jan.csv', csv, dry_run: true })
      .expect(200);
    assert.equal(body.rowsValid, 2);
    assert.equal(body.rowsLoaded, 0);
    assert.equal(body.rejects[0].rowNumber, 4);
    const batches = await api().get('/api/imports').expect(200);
    assert.equal(batches.body.length, 0);
  });

  it('loads valid rows and records the rejects', async () => {
    const { body } = await api().post('/api/imports/outages').send({ filename: 'jan.csv', csv }).expect(201);
    assert.equal(body.rowsLoaded, 2);
    assert.equal(body.rowsRejected, 1);

    const rejects = await api().get(`/api/imports/${body.importBatchId}/rejects`).expect(200);
    assert.equal(rejects.body[0].raw.feeder_code, 'A-999');
    assert.match(rejects.body[0].reasons[0], /Unknown feeder/);

    const loaded = await api().get('/api/outages?from=2025-01-10&to=2025-01-11').expect(200);
    assert.deepEqual(loaded.body.data.map((o) => o.source), ['import', 'import']);
  });

  it('is idempotent: sending the file again loads nothing', async () => {
    const { body } = await api().post('/api/imports/outages').send({ filename: 'jan.csv', csv }).expect(201);
    assert.equal(body.rowsLoaded, 0);
    assert.equal(body.rowsRejected, 3);
  });

  it('rejects a file it cannot read', async () => {
    const { body } = await api().post('/api/imports/outages').send({ csv: 'a,b\n1,2' }).expect(400);
    assert.equal(body.error.code, 'bad_csv');
  });
});

describe('smart-meter data', () => {
  it('lists deliveries with what each one carried', async () => {
    const { body } = await api().get('/api/meter-data/deliveries').expect(200);
    assert.deepEqual(body.map((d) => [d.label, d.readings, d.meters]), [['First', 6, 2], ['Second', 4, 2]]);
  });

  it('reports coverage and observed energy as of the first delivery', async () => {
    const { body } = await api().get('/api/meter-data/coverage?as_of=1').expect(200);
    assert.equal(body.window.intervalsPerMeter, 6);
    assert.deepEqual(body.totals, {
      meters: 3,
      metersReporting: 2,
      silentMeters: 1,
      expectedIntervals: 18,
      observedIntervals: 6,
      coveragePct: (100 * 6) / 18,
      energyWh: 700,
    });
  });

  it('defaults to the latest delivery, where the corrected value wins', async () => {
    const { body } = await api().get('/api/meter-data/coverage').expect(200);
    assert.equal(body.asOf.label, 'Second');
    assert.equal(body.totals.observedIntervals, 9);
    assert.equal(body.totals.energyWh, 1720);
    assert.deepEqual(body.daily, [
      { date: '2025-03-01', expectedIntervals: 18, observedIntervals: 9, coveragePct: 50, energyWh: 1720 },
    ]);
    assert.deepEqual(
      body.meters.map((m) => [m.serial, m.observedIntervals, m.energyWh, m.status]),
      [['M1', 6, 1550, 'complete'], ['M2', 3, 170, 'partial'], ['M3', 0, 0, 'silent']],
    );
    assert.equal(body.meters[2].coveragePct, 0);
    assert.equal(body.meters[2].lastIntervalStart, null);
  });

  it('applies the feeder scope to every figure', async () => {
    const { body } = await api().get('/api/meter-data/coverage?feeder_id=1').expect(200);
    assert.equal(body.totals.meters, 2);
    assert.equal(body.totals.expectedIntervals, 12);
    assert.equal(body.totals.coveragePct, 75);
    assert.equal(body.daily[0].expectedIntervals, 12);
    const other = await api().get('/api/meter-data/coverage?feeder_id=2').expect(200);
    assert.equal(other.body.totals.energyWh, 0);
    assert.equal(other.body.totals.silentMeters, 1);
  });

  it('explains the change between two deliveries', async () => {
    const { body } = await api().get('/api/meter-data/compare?from=1&to=2').expect(200);
    assert.deepEqual(body.totals, {
      intervalsAdded: 3,
      intervalsRevised: 1,
      intervalsUnchanged: 5,
      energyWhFrom: 700,
      energyWhTo: 1720,
      energyWhChange: 1020,
    });
    assert.deepEqual(body.topMeters.map((m) => [m.serial, m.energyWhChange]), [['M1', 950], ['M2', 70]]);
    await api().get('/api/meter-data/compare?from=2&to=1').expect(422);
  });

  it('keeps a zero reading distinct from no reading, and names the source delivery', async () => {
    const { body } = await api().get('/api/meter-data/meters/1/intervals').expect(200);
    assert.deepEqual(body.intervals.map((i) => i.energyWh), [100, 200, 0, 350, 400, 500]);
    assert.deepEqual(body.intervals.map((i) => i.deliveryId), [1, 1, 1, 2, 2, 2]);
    assert.equal(body.intervals[0].intervalStart, '2025-03-01T00:00:00.000Z');

    const earlier = await api().get('/api/meter-data/meters/1/intervals?as_of=1').expect(200);
    assert.deepEqual(earlier.body.intervals.map((i) => i.energyWh), [100, 200, 0, 300, null, null]);

    const silent = await api().get('/api/meter-data/meters/3/intervals').expect(200);
    assert.deepEqual(silent.body.intervals.map((i) => i.energyWh), [null, null, null, null, null, null]);
    await api().get('/api/meter-data/meters/99/intervals').expect(404);
    await api().get('/api/meter-data/coverage?as_of=99').expect(404);
  });

  it('never rewrites raw history', async () => {
    const { rows } = await pool.query(
      `SELECT delivery_id, energy_wh FROM grid.meter_reading
        WHERE meter_id = 1 AND interval_start = '2025-03-01T03:00:00Z' ORDER BY delivery_id`,
    );
    assert.deepEqual(rows, [{ delivery_id: 1, energy_wh: 300 }, { delivery_id: 2, energy_wh: 350 }]);
  });
});

describe('read-only demo mode', () => {
  const demo = () => request(createApp({ readOnly: true }));
  const outage = {
    feeder_id: 1,
    cause_code: 'VEG',
    started_at: '2025-02-20T08:00:00-05:00',
    restored_at: '2025-02-20T09:00:00-05:00',
    customers_interrupted: 10,
  };
  const csv = 'feeder_code,cause_code,started_at,restored_at,customers_interrupted\nA-101,VEG,2025-02-21T08:00:00Z,2025-02-21T09:00:00Z,5';

  it('tells the client it is read-only, and is off by default', async () => {
    assert.equal((await demo().get('/api/meta').expect(200)).body.readOnly, true);
    assert.equal((await api().get('/api/meta').expect(200)).body.readOnly, false);
  });

  it('still serves every read', async () => {
    await demo().get('/api/reliability/summary').expect(200);
    await demo().get('/api/outages').expect(200);
    await demo().get('/api/meter-data/coverage').expect(200);
  });

  it('refuses every change and leaves the data untouched', async () => {
    const before = (await demo().get('/api/outages').expect(200)).body.total;
    const created = await demo().post('/api/outages').send(outage).expect(403);
    assert.equal(created.body.error.code, 'read_only');
    await demo().put('/api/outages/1').send(outage).expect(403);
    await demo().delete('/api/outages/1').expect(403);
    await demo().post('/api/imports/outages').send({ csv }).expect(403);
    await demo().post('/api/imports/outages').send({ csv, dry_run: false }).expect(403);
    assert.equal((await demo().get('/api/outages').expect(200)).body.total, before);
  });

  it('still allows a CSV dry run, which writes nothing', async () => {
    const { body } = await demo().post('/api/imports/outages').send({ csv, dry_run: true }).expect(200);
    assert.equal(body.rowsValid, 1);
    assert.equal(body.rowsLoaded, 0);
  });
});

describe('unknown routes', () => {
  it('returns a JSON 404 under /api', async () => {
    const { body } = await api().get('/api/nope').expect(404);
    assert.equal(body.error.code, 'not_found');
  });
});
