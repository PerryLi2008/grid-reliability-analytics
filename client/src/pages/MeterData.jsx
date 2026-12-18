import { useState } from 'react';
import { DailyCoverageChart, MeterIntervalChart } from '../charts/charts.jsx';
import { AsyncBoundary, ChartCard, DataTable, KpiTile, Meter, Modal, Segmented } from '../components/common.jsx';
import { fmtDate, fmtNumber, fmtUtcHour } from '../format.js';
import { useApi } from '../hooks/useApi.js';

const NO_FILTERS = { as_of: '', substation_id: '', feeder_id: '' };
const STATUS = {
  complete: { label: 'Complete', className: 'good' },
  partial: { label: 'Missing intervals', className: 'warning' },
  silent: { label: 'Silent', className: 'critical' },
};
const SHOW_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'incomplete', label: 'Incomplete' },
  { value: 'silent', label: 'Silent' },
];

const kwh = (wh) => fmtNumber(wh / 1000, 1);
const signed = (value, digits = 0) => `${value > 0 ? '+' : ''}${fmtNumber(value, digits)}`;

/** Every interval for one meter: a chart with gaps shaded, and the table behind it. */
function MeterDialog({ meter, asOf, onClose }) {
  const detail = useApi(`/meter-data/meters/${meter.meterId}/intervals`, { as_of: asOf });
  return (
    <Modal wide title={`Meter ${meter.serial} · feeder ${meter.feederCode}`} onClose={onClose}>
      <AsyncBoundary {...detail} hasData={Boolean(detail.data)}>
        {detail.data && (
          <ChartCard
            title="Hourly readings"
            subtitle={`${meter.observedIntervals} of ${meter.expectedIntervals} intervals read · shaded hours have no reading and are not estimated`}
            columns={[
              { key: 'intervalStart', header: 'Interval start', render: (row) => fmtUtcHour(row.intervalStart) },
              {
                key: 'energyWh',
                header: 'Energy (Wh)',
                numeric: true,
                render: (row) => (row.energyWh === null ? <span className="muted">No reading</span> : fmtNumber(row.energyWh)),
              },
              { key: 'deliveryId', header: 'Delivery', numeric: true, render: (row) => (row.deliveryId ? `#${row.deliveryId}` : '') },
            ]}
            rows={detail.data.intervals}
          >
            <MeterIntervalChart intervals={detail.data.intervals} />
          </ChartCard>
        )}
      </AsyncBoundary>
      <div className="form-actions">
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}

export default function MeterData() {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [show, setShow] = useState('all');
  const [selected, setSelected] = useState(null);

  const deliveries = useApi('/meter-data/deliveries');
  const substations = useApi('/substations');
  const feeders = useApi('/feeders');
  const coverage = useApi('/meter-data/coverage', filters);

  // Compare the delivery on screen with the one before it, when there is one.
  const asOfId = coverage.data?.asOf.deliveryId;
  const previous = (deliveries.data ?? []).filter((d) => d.deliveryId < asOfId).at(-1);
  const comparison = useApi(previous ? '/meter-data/compare' : null, {
    from: previous?.deliveryId,
    to: asOfId,
    substation_id: filters.substation_id,
    feeder_id: filters.feeder_id,
  });

  const setFilter = (field) => (event) =>
    setFilters((f) => ({
      ...f,
      [field]: event.target.value,
      // A feeder belongs to one substation, so changing substation clears it.
      ...(field === 'substation_id' ? { feeder_id: '' } : {}),
    }));
  const feederOptions = (feeders.data ?? []).filter(
    (f) => !filters.substation_id || String(f.substationId) === filters.substation_id,
  );

  const c = coverage.data;
  const meters = (c?.meters ?? []).filter(
    (m) => show === 'all' || (show === 'silent' ? m.status === 'silent' : m.status !== 'complete'),
  );
  const change = comparison.data?.totals;

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Meter data</h1>
          <div className="muted">
            {c &&
              `Hourly smart-meter readings, ${fmtDate(c.window.start.slice(0, 10))} to ${fmtUtcHour(c.window.end)} · days are UTC`}
          </div>
        </div>
        <div className="filters">
          <label className="field">
            As of delivery
            <select value={filters.as_of} onChange={setFilter('as_of')}>
              <option value="">Latest</option>
              {(deliveries.data ?? []).map((d) => (
                <option key={d.deliveryId} value={d.deliveryId}>
                  #{d.deliveryId} {d.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Substation
            <select value={filters.substation_id} onChange={setFilter('substation_id')}>
              <option value="">All</option>
              {(substations.data ?? []).map((s) => (
                <option key={s.substationId} value={s.substationId}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Feeder
            <select value={filters.feeder_id} onChange={setFilter('feeder_id')}>
              <option value="">All</option>
              {feederOptions.map((f) => (
                <option key={f.feederId} value={f.feederId}>
                  {f.code}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => {
              setFilters(NO_FILTERS);
              setShow('all');
            }}
          >
            Reset
          </button>
        </div>
      </div>

      <AsyncBoundary {...coverage} hasData={Boolean(c)}>
        {c && (
          <div className="stack">
            <div className="grid kpis" style={{ marginBottom: 0 }}>
              <KpiTile
                label="Interval coverage"
                value={c.totals.coveragePct}
                unit="%"
                note={`${fmtNumber(c.totals.observedIntervals)} of ${fmtNumber(c.totals.expectedIntervals)} intervals read`}
              />
              <KpiTile
                label="Observed energy"
                value={c.totals.energyWh / 1000}
                unit="kWh"
                note="Sum of readings received; gaps are not estimated"
              />
              <KpiTile
                label="Meters reporting"
                value={`${fmtNumber(c.totals.metersReporting)} of ${fmtNumber(c.totals.meters)}`}
                note={`As of delivery #${c.asOf.deliveryId}, ${c.asOf.label.toLowerCase()}`}
              />
              <KpiTile label="Silent meters" value={c.totals.silentMeters} digits={0} note="No reading in the whole window" />
            </div>

            <div className="grid two" style={{ marginBottom: 0 }}>
              <ChartCard
                title="Coverage by day"
                subtitle="Share of expected intervals that have a reading"
                columns={[
                  { key: 'date', header: 'Day (UTC)', render: (row) => fmtDate(row.date) },
                  { key: 'coveragePct', header: 'Coverage', numeric: true, render: (row) => `${fmtNumber(row.coveragePct, 1)}%` },
                  { key: 'observedIntervals', header: 'Read', numeric: true, render: (row) => fmtNumber(row.observedIntervals) },
                  { key: 'expectedIntervals', header: 'Expected', numeric: true, render: (row) => fmtNumber(row.expectedIntervals) },
                  { key: 'energyWh', header: 'Energy (kWh)', numeric: true, render: (row) => kwh(row.energyWh) },
                ]}
                rows={c.daily}
              >
                <DailyCoverageChart daily={c.daily} />
              </ChartCard>

              <section className="card">
                <div className="card-header">
                  <div>
                    <h2>Change since the previous delivery</h2>
                    <div className="muted small">
                      {previous
                        ? `#${previous.deliveryId} ${previous.label} to #${c.asOf.deliveryId} ${c.asOf.label}`
                        : 'This is the first delivery, so there is nothing to compare.'}
                    </div>
                  </div>
                </div>
                {previous && (
                  <AsyncBoundary {...comparison} hasData={Boolean(change)}>
                    {change && (
                      <>
                        <dl className="facts">
                          <div><dt>Intervals added</dt><dd>{fmtNumber(change.intervalsAdded)}</dd></div>
                          <div><dt>Values corrected</dt><dd>{fmtNumber(change.intervalsRevised)}</dd></div>
                          <div><dt>Unchanged</dt><dd>{fmtNumber(change.intervalsUnchanged)}</dd></div>
                          <div><dt>Observed energy</dt><dd>{signed(change.energyWhChange / 1000, 1)} kWh</dd></div>
                        </dl>
                        <h3>Meters that changed most</h3>
                        <DataTable
                          rowKey={(row) => row.meterId}
                          rows={comparison.data.topMeters}
                          empty="No meter changed."
                          columns={[
                            { key: 'serial', header: 'Meter' },
                            { key: 'feederCode', header: 'Feeder' },
                            { key: 'intervalsAdded', header: 'Added', numeric: true },
                            { key: 'intervalsRevised', header: 'Corrected', numeric: true },
                            { key: 'energyWhChange', header: 'Energy (kWh)', numeric: true, render: (row) => signed(row.energyWhChange / 1000, 1) },
                          ]}
                        />
                      </>
                    )}
                  </AsyncBoundary>
                )}
              </section>
            </div>

            <section className="card">
              <div className="card-header">
                <div>
                  <h2>Meters</h2>
                  <div className="muted small">Select a meter to see every interval</div>
                </div>
                <Segmented label="Show" options={SHOW_OPTIONS} value={show} onChange={setShow} />
              </div>
              <DataTable
                sortable
                scroll
                initialSort={{ key: 'coveragePct', descending: false }}
                rowKey={(row) => row.meterId}
                rows={meters}
                empty="No meters match."
                columns={[
                  {
                    key: 'serial',
                    header: 'Meter',
                    render: (row) => (
                      <button type="button" className="link" onClick={() => setSelected(row)}>
                        {row.serial}
                      </button>
                    ),
                  },
                  { key: 'feederCode', header: 'Feeder' },
                  { key: 'coveragePct', header: 'Coverage', render: (row) => <Meter pct={row.coveragePct} digits={1} /> },
                  { key: 'observedIntervals', header: 'Intervals read', numeric: true, render: (row) => fmtNumber(row.observedIntervals) },
                  { key: 'energyWh', header: 'Energy (kWh)', numeric: true, render: (row) => kwh(row.energyWh) },
                  {
                    key: 'lastIntervalStart',
                    header: 'Last reading',
                    sortValue: (row) => row.lastIntervalStart ?? '',
                    render: (row) => (row.lastIntervalStart ? fmtUtcHour(row.lastIntervalStart) : <span className="muted">None</span>),
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    render: (row) => <span className={`tag ${STATUS[row.status].className}`}>{STATUS[row.status].label}</span>,
                  },
                ]}
              />
            </section>
          </div>
        )}
      </AsyncBoundary>

      {selected && <MeterDialog meter={selected} asOf={filters.as_of} onClose={() => setSelected(null)} />}
    </>
  );
}
