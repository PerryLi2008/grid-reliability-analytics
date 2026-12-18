import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { notFound, parse } from '../lib/errors.js';
import { ISO_WITH_OFFSET } from '../lib/outageRules.js';
import * as feeders from '../services/feeders.js';
import * as imports from '../services/imports.js';
import * as meterData from '../services/meterData.js';
import * as outages from '../services/outages.js';
import * as reliability from '../services/reliability.js';
import * as risk from '../services/risk.js';

// ---- Request schemas -------------------------------------------------------
// Query-string values arrive as text, so numbers are coerced and booleans are
// spelled 'true' / 'false'.

const id = z.coerce.number().int().positive();
const flag = z.enum(['true', 'false']).default('false').transform((value) => value === 'true');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const isoMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
const isoDateTime = z.string().regex(ISO_WITH_OFFSET, 'Use ISO 8601 with a UTC offset');

const idParam = z.object({ id });

const reliabilityQuery = z.object({
  year: z.coerce.number().int().min(1990).max(2100).optional(),
  exclude_med: flag,
  feeder_id: id.optional(),
});

const forecastQuery = z.object({
  horizon: z.coerce.number().int().min(1).max(60).default(24),
  growth_pct: z.coerce.number().min(-10).max(25).default(0),
  added_mw: z.coerce.number().min(-50).max(50).default(0),
  start_month: isoMonth.optional(),
});

const outageListQuery = z.object({
  feeder_id: id.optional(),
  cause_code: z.string().max(10).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  sort: z
    .enum(['started_at', 'duration_min', 'customers_interrupted', 'customer_minutes'])
    .default('started_at'),
  order: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(25),
});

const outageBody = z.object({
  feeder_id: z.number().int().positive(),
  cause_code: z.string().min(1).max(10),
  started_at: isoDateTime,
  restored_at: isoDateTime,
  customers_interrupted: z.number().int().min(1),
  notes: z.string().max(500).nullish(),
});

const importBody = z.object({
  filename: z.string().min(1).max(200).default('upload.csv'),
  csv: z.string().min(1),
  dry_run: z.boolean().default(false),
});

const meterScopeQuery = z.object({
  as_of: id.optional(),
  substation_id: id.optional(),
  feeder_id: id.optional(),
});

const meterCompareQuery = z
  .object({ from: id, to: id, substation_id: id.optional(), feeder_id: id.optional() })
  .refine((q) => q.from < q.to, { path: ['to'], message: 'Must be a later delivery than "from"' });

// ---- Routes ----------------------------------------------------------------

export const api = Router();

api.get('/health', async (req, res) => {
  await query('SELECT 1');
  res.json({ status: 'ok' });
});

api.get('/meta', async (req, res) => {
  res.json({ ...(await reliability.getMeta()), readOnly: req.app.locals.readOnly });
});

// Reliability
api.get('/reliability/summary', async (req, res) => {
  const q = parse(reliabilityQuery, req.query);
  res.json(await reliability.getSummary({ year: q.year, excludeMed: q.exclude_med }));
});

api.get('/reliability/monthly', async (req, res) => {
  const q = parse(reliabilityQuery, req.query);
  const result = await reliability.getMonthly({
    year: q.year,
    feederId: q.feeder_id,
    excludeMed: q.exclude_med,
  });
  if (!result) throw notFound('Feeder');
  res.json(result);
});

api.get('/reliability/causes', async (req, res) => {
  const q = parse(reliabilityQuery, req.query);
  res.json(await reliability.getByCause({ year: q.year, excludeMed: q.exclude_med }));
});

api.get('/reliability/feeders', async (req, res) => {
  const q = parse(reliabilityQuery, req.query);
  res.json(await reliability.getByFeeder({ year: q.year, excludeMed: q.exclude_med }));
});

api.get('/reliability/major-event-days', async (req, res) => {
  res.json(await reliability.getMajorEventDays());
});

// Feeders and forecasting
api.get('/substations', async (req, res) => {
  res.json(await feeders.listSubstations());
});

api.get('/feeders', async (req, res) => {
  res.json(await feeders.listFeeders());
});

api.get('/feeders/:id', async (req, res) => {
  const feeder = await feeders.getFeeder(parse(idParam, req.params).id);
  if (!feeder) throw notFound('Feeder');
  res.json(feeder);
});

api.get('/feeders/:id/forecast', async (req, res) => {
  const q = parse(forecastQuery, req.query);
  const forecast = await feeders.getForecast(parse(idParam, req.params).id, {
    horizon: q.horizon,
    growthPct: q.growth_pct,
    addedMw: q.added_mw,
    startMonth: q.start_month ?? null,
  });
  if (!forecast) throw notFound('Feeder');
  res.json(forecast);
});

// Outage risk
api.get('/risk/feeders', async (req, res) => {
  res.json(await risk.getFeederRisk());
});

// Outage events
api.get('/cause-codes', async (req, res) => {
  res.json(await outages.listCauseCodes());
});

api.get('/outages', async (req, res) => {
  const q = parse(outageListQuery, req.query);
  res.json(
    await outages.listOutages({
      feederId: q.feeder_id,
      causeCode: q.cause_code,
      from: q.from,
      to: q.to,
      sort: q.sort,
      order: q.order,
      page: q.page,
      pageSize: q.page_size,
    }),
  );
});

api.get('/outages/:id', async (req, res) => {
  const outage = await outages.getOutage(parse(idParam, req.params).id);
  if (!outage) throw notFound('Outage');
  res.json(outage);
});

api.post('/outages', async (req, res) => {
  const created = await outages.createOutage(parse(outageBody, req.body));
  res.status(201).location(`/api/outages/${created.outageId}`).json(created);
});

api.put('/outages/:id', async (req, res) => {
  const { id: outageId } = parse(idParam, req.params);
  res.json(await outages.updateOutage(outageId, parse(outageBody, req.body)));
});

api.delete('/outages/:id', async (req, res) => {
  await outages.deleteOutage(parse(idParam, req.params).id);
  res.status(204).end();
});

// CSV import
api.post('/imports/outages', async (req, res) => {
  const body = parse(importBody, req.body);
  const result = await imports.importOutages({
    filename: body.filename,
    csv: body.csv,
    dryRun: body.dry_run,
  });
  res.status(body.dry_run ? 200 : 201).json(result);
});

api.get('/imports', async (req, res) => {
  res.json(await imports.listImportBatches());
});

api.get('/imports/:id/rejects', async (req, res) => {
  res.json(await imports.listRejects(parse(idParam, req.params).id));
});

// Smart-meter interval data
api.get('/meter-data/deliveries', async (req, res) => {
  res.json(await meterData.listDeliveries());
});

api.get('/meter-data/coverage', async (req, res) => {
  const q = parse(meterScopeQuery, req.query);
  res.json(
    await meterData.getCoverage({ asOf: q.as_of, substationId: q.substation_id, feederId: q.feeder_id }),
  );
});

api.get('/meter-data/compare', async (req, res) => {
  const q = parse(meterCompareQuery, req.query);
  res.json(
    await meterData.compareDeliveries({
      from: q.from,
      to: q.to,
      substationId: q.substation_id,
      feederId: q.feeder_id,
    }),
  );
});

api.get('/meter-data/meters/:id/intervals', async (req, res) => {
  const q = parse(meterScopeQuery, req.query);
  res.json(await meterData.getMeterIntervals(parse(idParam, req.params).id, { asOf: q.as_of }));
});
