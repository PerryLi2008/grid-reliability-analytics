import { useState } from 'react';
import { api } from '../api.js';
import sampleCsv from '../assets/sampleOutages.csv?raw';
import { AsyncBoundary, DataTable } from '../components/common.jsx';
import { fmtDateTime, fmtNumber } from '../format.js';
import { useApi } from '../hooks/useApi.js';
import { useReadOnly } from '../hooks/useReadOnly.js';

const REJECT_COLUMNS = [
  { key: 'rowNumber', header: 'Row', numeric: true },
  { key: 'reasons', header: 'Why it was rejected', wrap: true, render: (row) => row.reasons.join('; ') },
  { key: 'raw', header: 'Values as received', wrap: true, render: (row) => Object.values(row.raw).join(', ') },
];

export default function DataImport() {
  const readOnly = useReadOnly();
  const [filename, setFilename] = useState('outages.csv');
  const [csv, setCsv] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [openBatch, setOpenBatch] = useState(null);

  const batches = useApi('/imports');
  const rejects = useApi(openBatch ? `/imports/${openBatch}/rejects` : null);

  async function chooseFile(event) {
    const file = event.target.files[0];
    if (!file) return;
    setFilename(file.name);
    setCsv(await file.text());
    setResult(null);
  }

  async function run(dryRun) {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.post('/imports/outages', { filename, csv, dry_run: dryRun }));
      if (!dryRun) batches.reload();
    } catch (err) {
      setResult(null);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Data import</h1>
          <div className="muted">Load outage events from a CSV file. Each row is validated before anything is stored.</div>
        </div>
      </div>

      <div className="stack">
        <section className="card">
          <div className="card-header">
            <div>
              <h2>Outage CSV</h2>
              <div className="muted small">
                Columns: feeder_code, cause_code, started_at, restored_at, customers_interrupted, notes. Times are ISO
                8601 with a UTC offset.
              </div>
            </div>
            <div className="card-actions">
              <input type="file" accept=".csv,text/csv" onChange={chooseFile} aria-label="Choose a CSV file" />
              <button
                type="button"
                onClick={() => {
                  setFilename('sample_outages.csv');
                  setCsv(sampleCsv);
                  setResult(null);
                }}
              >
                Use sample file
              </button>
            </div>
          </div>
          <textarea
            rows={10}
            value={csv}
            onChange={(event) => setCsv(event.target.value)}
            placeholder="Paste CSV here, choose a file, or use the sample."
            aria-label="CSV content"
          />
          <div className="form-actions">
            <button type="button" disabled={!csv.trim() || busy} onClick={() => run(true)}>
              Validate only
            </button>
            <button type="button" className="primary" disabled={!csv.trim() || busy || readOnly} onClick={() => run(false)}>
              Validate and load
            </button>
          </div>

          {error && (
            <div className="notice error" role="alert">
              {error}
            </div>
          )}
          {result && (
            <>
              <div className={`notice ${result.rowsRejected ? '' : 'success'}`} role="status">
                {result.dryRun
                  ? `Dry run: ${result.rowsValid} of ${result.rowsTotal} rows are valid. Nothing was stored.`
                  : `Loaded ${result.rowsLoaded} of ${result.rowsTotal} rows as batch #${result.importBatchId}.`}{' '}
                {result.rowsRejected > 0 && `${result.rowsRejected} rejected.`}
              </div>
              {result.rejects.length > 0 && <DataTable columns={REJECT_COLUMNS} rows={result.rejects} rowKey={(row) => row.rowNumber} />}
            </>
          )}
        </section>

        <section className="card">
          <div className="card-header">
            <h2>Import history</h2>
          </div>
          <AsyncBoundary {...batches} hasData={Boolean(batches.data)}>
            <DataTable
              rowKey={(row) => row.importBatchId}
              rows={batches.data ?? []}
              empty="No imports yet."
              columns={[
                { key: 'importBatchId', header: 'Batch', numeric: true },
                { key: 'filename', header: 'File' },
                { key: 'receivedAt', header: 'Received', render: (row) => fmtDateTime(row.receivedAt) },
                { key: 'rowsTotal', header: 'Rows', numeric: true, render: (row) => fmtNumber(row.rowsTotal) },
                { key: 'rowsLoaded', header: 'Loaded', numeric: true, render: (row) => fmtNumber(row.rowsLoaded) },
                { key: 'rowsRejected', header: 'Rejected', numeric: true, render: (row) => fmtNumber(row.rowsRejected) },
                {
                  key: 'actions',
                  header: '',
                  render: (row) =>
                    row.rowsRejected > 0 && (
                      <button
                        type="button"
                        className="link"
                        onClick={() => setOpenBatch(openBatch === row.importBatchId ? null : row.importBatchId)}
                      >
                        {openBatch === row.importBatchId ? 'Hide rejects' : 'Show rejects'}
                      </button>
                    ),
                },
              ]}
            />
          </AsyncBoundary>
          {openBatch && (
            <>
              <h3>Rejected rows in batch #{openBatch}</h3>
              <AsyncBoundary {...rejects} hasData={Boolean(rejects.data)}>
                <DataTable columns={REJECT_COLUMNS} rows={rejects.data ?? []} rowKey={(row) => row.rowNumber} />
              </AsyncBoundary>
            </>
          )}
        </section>
      </div>
    </>
  );
}
