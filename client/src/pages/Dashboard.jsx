import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CauseChart, INDEX_META, MonthlyIndexChart } from '../charts/charts.jsx';
import { AsyncBoundary, ChartCard, DataTable, KpiTile, Segmented } from '../components/common.jsx';
import { fmtMonth, fmtNumber, fmtPeriod } from '../format.js';
import { useApi } from '../hooks/useApi.js';

const METRIC_OPTIONS = Object.entries(INDEX_META).map(([value, meta]) => ({ value, label: meta.label }));

export default function Dashboard() {
  const [year, setYear] = useState('');
  const [excludeMed, setExcludeMed] = useState(true);
  const [metric, setMetric] = useState('saidi');

  const params = { year, exclude_med: excludeMed };
  const meta = useApi('/meta');
  const summary = useApi('/reliability/summary', params);
  const monthly = useApi('/reliability/monthly', params);
  const causes = useApi('/reliability/causes', params);
  const feeders = useApi('/reliability/feeders', params);

  const s = summary.data;
  const priorLabel = s ? `vs same period ${s.year - 1}` : '';
  const worst = feeders.data
    ? [...feeders.data.feeders].sort((a, b) => b.saidi - a.saidi).slice(0, 10)
    : [];
  const metricMeta = INDEX_META[metric];

  return (
    <>
      <div className="page-header">
        <div>
          <h1>System reliability</h1>
          <div className="muted">
            {s && `${fmtPeriod(s.period)} · ${fmtNumber(s.customersServed)} customers served`}
            {s?.period.isPartial && ' · year to date'}
          </div>
        </div>
        <div className="filters">
          <label className="field">
            Reporting year
            <select value={year} onChange={(event) => setYear(event.target.value)}>
              <option value="">Latest</option>
              {(meta.data?.years ?? []).map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={excludeMed} onChange={(event) => setExcludeMed(event.target.checked)} />
            Exclude major event days
          </label>
        </div>
      </div>

      <AsyncBoundary {...summary} hasData={Boolean(s)}>
        {s && (
          <div className="grid kpis">
            <KpiTile label="SAIDI" value={s.current.saidi} unit="min" prior={s.prior.saidi} priorLabel={priorLabel} />
            <KpiTile label="SAIFI" value={s.current.saifi} digits={2} prior={s.prior.saifi} priorLabel={priorLabel} />
            <KpiTile label="CAIDI" value={s.current.caidi} digits={0} unit="min" prior={s.prior.caidi} priorLabel={priorLabel} />
            <KpiTile
              label="Major event days"
              value={s.current.majorEventDays}
              digits={0}
              note={`${excludeMed ? 'Excluded from' : 'Included in'} the indices · ${s.prior.majorEventDays} in ${s.year - 1}`}
            />
          </div>
        )}
      </AsyncBoundary>

      <div className="grid two">
        <ChartCard
          title={`${metricMeta.label} by month`}
          subtitle={metricMeta.long}
          actions={<Segmented label="Index" options={METRIC_OPTIONS} value={metric} onChange={setMetric} />}
          columns={[
            { key: 'month', header: 'Month', render: (row) => fmtMonth(row.month) },
            { key: 'saidi', header: 'SAIDI (min)', numeric: true, render: (row) => fmtNumber(row.saidi, 1) },
            { key: 'saifi', header: 'SAIFI', numeric: true, render: (row) => fmtNumber(row.saifi, 3) },
            { key: 'caidi', header: 'CAIDI (min)', numeric: true, render: (row) => fmtNumber(row.caidi, 0) },
            { key: 'events', header: 'Events', numeric: true },
          ]}
          rows={monthly.data?.months ?? []}
        >
          <AsyncBoundary {...monthly} hasData={Boolean(monthly.data)}>
            {monthly.data && <MonthlyIndexChart months={monthly.data.months} metric={metric} />}
          </AsyncBoundary>
        </ChartCard>

        <ChartCard
          title="SAIDI by cause"
          subtitle="Minutes per customer served, largest first"
          columns={[
            { key: 'description', header: 'Cause' },
            { key: 'saidi', header: 'SAIDI (min)', numeric: true, render: (row) => fmtNumber(row.saidi, 1) },
            { key: 'sharePct', header: 'Share', numeric: true, render: (row) => `${fmtNumber(row.sharePct, 1)}%` },
            { key: 'events', header: 'Events', numeric: true },
          ]}
          rows={causes.data?.causes ?? []}
        >
          <AsyncBoundary {...causes} hasData={Boolean(causes.data)}>
            {causes.data && <CauseChart causes={causes.data.causes} />}
          </AsyncBoundary>
        </ChartCard>
      </div>

      <section className="card">
        <div className="card-header">
          <div>
            <h2>Worst-performing feeders</h2>
            <div className="muted small">Top 10 by feeder SAIDI, on each feeder&apos;s own customer count</div>
          </div>
          <Link to="/feeders">All feeders</Link>
        </div>
        <AsyncBoundary {...feeders} hasData={Boolean(feeders.data)}>
          <DataTable
            rowKey={(row) => row.feederId}
            rows={worst}
            columns={[
              { key: 'code', header: 'Feeder', render: (row) => <Link to={`/feeders/${row.feederId}`}>{row.code}</Link> },
              { key: 'substationName', header: 'Substation' },
              { key: 'customersServed', header: 'Customers', numeric: true, render: (row) => fmtNumber(row.customersServed) },
              { key: 'events', header: 'Events', numeric: true },
              { key: 'saidi', header: 'SAIDI (min)', numeric: true, render: (row) => fmtNumber(row.saidi, 1) },
              { key: 'saifi', header: 'SAIFI', numeric: true, render: (row) => fmtNumber(row.saifi, 2) },
              { key: 'caidi', header: 'CAIDI (min)', numeric: true, render: (row) => fmtNumber(row.caidi, 0) },
            ]}
          />
        </AsyncBoundary>
      </section>
    </>
  );
}
