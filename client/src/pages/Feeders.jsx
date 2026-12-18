import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AsyncBoundary, DataTable, LoadingTag, Meter } from '../components/common.jsx';
import { fmtNumber, fmtPeriod } from '../format.js';
import { useApi } from '../hooks/useApi.js';

export default function Feeders() {
  const [search, setSearch] = useState('');
  const [substation, setSubstation] = useState('');
  const feeders = useApi('/feeders');
  const reliability = useApi('/reliability/feeders', { exclude_med: true });
  const substations = useApi('/substations');

  // Join the two API results on feeder id.
  const indices = new Map((reliability.data?.feeders ?? []).map((row) => [row.feederId, row]));
  const rows = (feeders.data ?? [])
    .map((feeder) => ({ ...feeder, ...indices.get(feeder.feederId) }))
    .filter((row) => !substation || String(row.substationId) === substation)
    .filter((row) => !search || row.code.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Feeders</h1>
          <div className="muted">
            {reliability.data &&
              `Reliability for ${fmtPeriod(reliability.data.period)}, major event days excluded · loading from the latest 12 months`}
          </div>
        </div>
        <div className="filters">
          <label className="field">
            Search
            <input type="search" placeholder="Feeder code" value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
          <label className="field">
            Substation
            <select value={substation} onChange={(event) => setSubstation(event.target.value)}>
              <option value="">All</option>
              {(substations.data ?? []).map((s) => (
                <option key={s.substationId} value={s.substationId}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <section className="card">
        <AsyncBoundary loading={feeders.loading} error={feeders.error ?? reliability.error} hasData={Boolean(feeders.data)}>
          <DataTable
            sortable
            initialSort={{ key: 'loadingPct', descending: true }}
            rowKey={(row) => row.feederId}
            rows={rows}
            empty="No feeders match the filters."
            columns={[
              { key: 'code', header: 'Feeder', render: (row) => <Link to={`/feeders/${row.feederId}`}>{row.code}</Link> },
              { key: 'substationName', header: 'Substation' },
              { key: 'voltageKv', header: 'kV', numeric: true, render: (row) => fmtNumber(row.voltageKv, 1) },
              { key: 'customersServed', header: 'Customers', numeric: true, render: (row) => fmtNumber(row.customersServed) },
              { key: 'circuitMiles', header: 'Miles', numeric: true, render: (row) => fmtNumber(row.circuitMiles, 1) },
              { key: 'saidi', header: 'SAIDI (min)', numeric: true, render: (row) => fmtNumber(row.saidi, 1) },
              { key: 'saifi', header: 'SAIFI', numeric: true, render: (row) => fmtNumber(row.saifi, 2) },
              { key: 'annualPeakMw', header: 'Peak MW', numeric: true, render: (row) => fmtNumber(row.annualPeakMw, 2) },
              { key: 'ratingMw', header: 'Rating MW', numeric: true, render: (row) => fmtNumber(row.ratingMw, 1) },
              { key: 'loadingPct', header: 'Loading', render: (row) => <Meter pct={row.loadingPct} warnAt={90} critAt={100} /> },
              { key: 'status', header: 'Status', sortValue: (row) => row.loadingPct, render: (row) => <LoadingTag pct={row.loadingPct} /> },
            ]}
          />
        </AsyncBoundary>
      </section>
    </>
  );
}
