import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { LoadForecastChart, MonthlyIndexChart } from '../charts/charts.jsx';
import { AsyncBoundary, ChartCard, DataTable, LoadingTag } from '../components/common.jsx';
import { fmtDateTime, fmtDuration, fmtMonth, fmtNumber } from '../format.js';
import { useApi } from '../hooks/useApi.js';

const NO_SCENARIO = { horizon: 24, added_mw: 0, start_month: '', growth_pct: 0 };

/** The capacity screen's answer for one load series. */
function CapacityFacts({ title, result }) {
  const when = (month) => (month ? fmtMonth(month) : 'Not within the horizon');
  return (
    <div>
      <h3>{title}</h3>
      <dl className="facts">
        <div>
          <dt>Reaches planning threshold</dt>
          <dd>{when(result.planningTriggerMonth)}</dd>
        </div>
        <div>
          <dt>Reaches rating</dt>
          <dd>{when(result.overloadMonth)}</dd>
        </div>
        <div>
          <dt>Highest loading</dt>
          <dd>
            {fmtNumber(result.peakLoadingPct, 0)}% in {fmtMonth(result.peakMonth)}
          </dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            <LoadingTag pct={result.peakLoadingPct} />
          </dd>
        </div>
      </dl>
    </div>
  );
}

export default function FeederDetail() {
  const { id } = useParams();
  const [applied, setApplied] = useState(NO_SCENARIO);
  const [draft, setDraft] = useState(NO_SCENARIO);
  const set = (field) => (event) => setDraft((d) => ({ ...d, [field]: event.target.value }));

  const feeder = useApi(`/feeders/${id}`);
  const forecast = useApi(`/feeders/${id}/forecast`, applied);
  const monthly = useApi('/reliability/monthly', { feeder_id: id, exclude_med: true });
  const outages = useApi('/outages', { feeder_id: id, page_size: 8 });

  const f = feeder.data;
  const fc = forecast.data;

  return (
    <>
      <div className="page-header">
        <div>
          <div className="small">
            <Link to="/feeders">Feeders</Link> /
          </div>
          <h1>{f ? f.code : 'Feeder'}</h1>
          <div className="muted">{f && `${f.substationName} substation · ${f.region} region`}</div>
        </div>
      </div>

      <div className="stack">
        <section className="card">
          <AsyncBoundary {...feeder} hasData={Boolean(f)}>
            {f && (
              <dl className="facts">
                <div><dt>Voltage</dt><dd>{fmtNumber(f.voltageKv, 1)} kV</dd></div>
                <div><dt>Customers served</dt><dd>{fmtNumber(f.customersServed)}</dd></div>
                <div><dt>Circuit length</dt><dd>{fmtNumber(f.circuitMiles, 1)} mi</dd></div>
                <div><dt>Overhead</dt><dd>{fmtNumber(f.overheadPct)}%</dd></div>
                <div><dt>Rating</dt><dd>{fmtNumber(f.ratingMva, 1)} MVA ({fmtNumber(f.ratingMw, 1)} MW)</dd></div>
                <div><dt>Peak, latest 12 months</dt><dd>{fmtNumber(f.annualPeakMw, 2)} MW</dd></div>
                <div><dt>Loading</dt><dd>{fmtNumber(f.loadingPct, 0)}% <LoadingTag pct={f.loadingPct} /></dd></div>
              </dl>
            )}
          </AsyncBoundary>
        </section>

        <ChartCard
          title="Peak load forecast"
          subtitle={
            fc &&
            `${fc.model.name} · trend ${fmtNumber(fc.model.trendMwPerYear, 2)} MW/yr` +
              (fc.backtest
                ? ` · 12-month backtest error ${fmtNumber(fc.backtest.mapeModel, 1)}% (same-month-last-year: ${fmtNumber(fc.backtest.mapeSeasonalNaive, 1)}%)`
                : '')
          }
          columns={[
            { key: 'month', header: 'Month', render: (row) => fmtMonth(row.month) },
            { key: 'peakMw', header: 'Forecast MW', numeric: true, render: (row) => fmtNumber(row.peakMw, 2) },
            { key: 'lower', header: 'Lower', numeric: true, render: (row) => fmtNumber(row.lower, 2) },
            { key: 'upper', header: 'Upper', numeric: true, render: (row) => fmtNumber(row.upper, 2) },
            { key: 'scenarioMw', header: 'What-if MW', numeric: true, render: (row) => fmtNumber(row.scenarioMw, 2) },
            {
              key: 'loading',
              header: 'Loading',
              numeric: true,
              render: (row) => `${fmtNumber((100 * (row.scenarioMw ?? row.peakMw)) / fc.ratingMw, 0)}%`,
            },
          ]}
          rows={fc?.forecast ?? []}
        >
          <form
            className="filters"
            style={{ marginBottom: '1rem' }}
            onSubmit={(event) => {
              event.preventDefault();
              setApplied(draft);
            }}
          >
            <label className="field">
              Horizon
              <select value={draft.horizon} onChange={set('horizon')}>
                <option value="12">12 months</option>
                <option value="24">24 months</option>
                <option value="36">36 months</option>
              </select>
            </label>
            <label className="field">
              New block load (MW)
              <input type="number" step="0.1" min="-50" max="50" value={draft.added_mw} onChange={set('added_mw')} style={{ width: '8rem' }} />
            </label>
            <label className="field">
              Connects in
              <input type="month" value={draft.start_month} onChange={set('start_month')} />
            </label>
            <label className="field">
              Extra growth (%/yr)
              <input type="number" step="0.5" min="-10" max="25" value={draft.growth_pct} onChange={set('growth_pct')} style={{ width: '8rem' }} />
            </label>
            <button type="submit" className="primary">
              Apply what-if
            </button>
            <button
              type="button"
              onClick={() => {
                setDraft(NO_SCENARIO);
                setApplied(NO_SCENARIO);
              }}
            >
              Reset
            </button>
          </form>
          <AsyncBoundary {...forecast} hasData={Boolean(fc)}>
            {fc && (
              <>
                <LoadForecastChart forecast={fc} />
                <CapacityFacts title="Baseline forecast" result={fc.capacity.baseline} />
                {fc.capacity.scenario && <CapacityFacts title="With the what-if" result={fc.capacity.scenario} />}
                <p className="muted small">
                  Rating in MW assumes a power factor of {fc.assumptions.powerFactor}. The planning threshold is{' '}
                  {fc.assumptions.planningThresholdPct}% of rating.
                </p>
              </>
            )}
          </AsyncBoundary>
        </ChartCard>

        <div className="grid two">
          <ChartCard
            title="SAIDI by month"
            subtitle={monthly.data && `${monthly.data.year}, major event days excluded, feeder customers as the base`}
            columns={[
              { key: 'month', header: 'Month', render: (row) => fmtMonth(row.month) },
              { key: 'saidi', header: 'SAIDI (min)', numeric: true, render: (row) => fmtNumber(row.saidi, 1) },
              { key: 'events', header: 'Events', numeric: true },
            ]}
            rows={monthly.data?.months ?? []}
          >
            <AsyncBoundary {...monthly} hasData={Boolean(monthly.data)}>
              {monthly.data && <MonthlyIndexChart months={monthly.data.months} metric="saidi" />}
            </AsyncBoundary>
          </ChartCard>

          <section className="card">
            <div className="card-header">
              <h2>Recent outages</h2>
              <Link to={`/outages?feeder_id=${id}`}>All outages on this feeder</Link>
            </div>
            <AsyncBoundary {...outages} hasData={Boolean(outages.data)}>
              <DataTable
                rowKey={(row) => row.outageId}
                rows={outages.data?.data ?? []}
                columns={[
                  { key: 'startedAt', header: 'Started', render: (row) => fmtDateTime(row.startedAt) },
                  { key: 'causeCode', header: 'Cause' },
                  { key: 'durationMin', header: 'Duration', numeric: true, render: (row) => fmtDuration(row.durationMin) },
                  { key: 'customersInterrupted', header: 'Customers', numeric: true, render: (row) => fmtNumber(row.customersInterrupted) },
                ]}
              />
            </AsyncBoundary>
          </section>
        </div>
      </div>
    </>
  );
}
