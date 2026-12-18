import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { AsyncBoundary, Modal } from '../components/common.jsx';
import OutageForm from '../components/OutageForm.jsx';
import { fmtDateTime, fmtDuration, fmtNumber } from '../format.js';
import { useApi } from '../hooks/useApi.js';
import { useReadOnly } from '../hooks/useReadOnly.js';

const PAGE_SIZE = 20;
const NO_FILTERS = { feeder_id: '', cause_code: '', from: '', to: '' };
const COLUMNS = [
  { key: 'started_at', header: 'Started', sortable: true },
  { key: 'feeder', header: 'Feeder' },
  { key: 'cause', header: 'Cause' },
  { key: 'duration_min', header: 'Duration', sortable: true, numeric: true },
  { key: 'customers_interrupted', header: 'Customers', sortable: true, numeric: true },
  { key: 'customer_minutes', header: 'Customer-min', sortable: true, numeric: true },
  { key: 'type', header: 'Type' },
  { key: 'notes', header: 'Notes' },
  { key: 'actions', header: '' },
];

export default function Outages() {
  const readOnly = useReadOnly();
  const [searchParams] = useSearchParams();
  const [filters, setFilters] = useState({ ...NO_FILTERS, feeder_id: searchParams.get('feeder_id') ?? '' });
  const [sort, setSort] = useState({ key: 'started_at', order: 'desc' });
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(null); // null, 'new', or an outage row
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState(null);

  const feeders = useApi('/feeders');
  const causes = useApi('/cause-codes');
  const outages = useApi('/outages', { ...filters, sort: sort.key, order: sort.order, page, page_size: PAGE_SIZE });

  const setFilter = (field) => (event) => {
    setFilters((f) => ({ ...f, [field]: event.target.value }));
    setPage(1);
  };
  const toggleSort = (key) => {
    setSort((s) => ({ key, order: s.key === key && s.order === 'desc' ? 'asc' : 'desc' }));
    setPage(1);
  };
  const causeName = (code) => causes.data?.find((c) => c.causeCode === code)?.description ?? code;

  async function save(payload) {
    if (editing === 'new') await api.post('/outages', payload);
    else await api.put(`/outages/${editing.outageId}`, payload);
    setEditing(null);
    outages.reload();
  }

  async function confirmDelete() {
    try {
      await api.delete(`/outages/${deleting.outageId}`);
      setDeleting(null);
      outages.reload();
    } catch (error) {
      setDeleteError(error.message);
    }
  }

  const result = outages.data;
  const pages = result ? Math.max(1, Math.ceil(result.total / PAGE_SIZE)) : 1;

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Outages</h1>
          <div className="muted">{result && `${fmtNumber(result.total)} events match`}</div>
        </div>
        <button type="button" className="primary" disabled={readOnly} onClick={() => setEditing('new')}>
          Log outage
        </button>
      </div>

      <section className="card">
        <div className="filters" style={{ marginBottom: '1rem' }}>
          <label className="field">
            Feeder
            <select value={filters.feeder_id} onChange={setFilter('feeder_id')}>
              <option value="">All</option>
              {(feeders.data ?? []).map((f) => (
                <option key={f.feederId} value={f.feederId}>
                  {f.code}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Cause
            <select value={filters.cause_code} onChange={setFilter('cause_code')}>
              <option value="">All</option>
              {(causes.data ?? []).map((c) => (
                <option key={c.causeCode} value={c.causeCode}>
                  {c.description}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            From
            <input type="date" value={filters.from} onChange={setFilter('from')} />
          </label>
          <label className="field">
            To
            <input type="date" value={filters.to} onChange={setFilter('to')} />
          </label>
          <button
            type="button"
            onClick={() => {
              setFilters(NO_FILTERS);
              setPage(1);
            }}
          >
            Reset
          </button>
        </div>

        <AsyncBoundary {...outages} hasData={Boolean(result)}>
          {result && (
            <>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      {COLUMNS.map((column) => (
                        <th
                          key={column.key}
                          className={column.numeric ? 'num' : undefined}
                          aria-sort={sort.key === column.key ? `${sort.order}ending` : undefined}
                        >
                          {column.sortable ? (
                            <button type="button" onClick={() => toggleSort(column.key)}>
                              {column.header}
                              {sort.key === column.key ? (sort.order === 'desc' ? ' ↓' : ' ↑') : ''}
                            </button>
                          ) : (
                            column.header
                          )}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.data.length === 0 && (
                      <tr>
                        <td colSpan={COLUMNS.length} className="muted">
                          No outages match the filters.
                        </td>
                      </tr>
                    )}
                    {result.data.map((row) => (
                      <tr key={row.outageId}>
                        <td>{fmtDateTime(row.startedAt)}</td>
                        <td>{row.feederCode}</td>
                        <td>{causeName(row.causeCode)}</td>
                        <td className="num">{fmtDuration(row.durationMin)}</td>
                        <td className="num">{fmtNumber(row.customersInterrupted)}</td>
                        <td className="num">{fmtNumber(row.customerMinutes)}</td>
                        <td>
                          <span className="tag">{row.isSustained ? 'Sustained' : 'Momentary'}</span>
                        </td>
                        <td className="wrap">{row.notes}</td>
                        <td>
                          <span className="row-actions" hidden={readOnly}>
                            <button type="button" className="link" onClick={() => setEditing(row)}>
                              Edit
                            </button>
                            <button
                              type="button"
                              className="link"
                              onClick={() => {
                                setDeleteError(null);
                                setDeleting(row);
                              }}
                            >
                              Delete
                            </button>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="pager">
                <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  Previous
                </button>
                <span>
                  Page {page} of {pages}
                </span>
                <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                  Next
                </button>
              </div>
            </>
          )}
        </AsyncBoundary>
      </section>

      {editing && (
        <Modal title={editing === 'new' ? 'Log outage' : `Edit outage on ${editing.feederCode}`} onClose={() => setEditing(null)}>
          <OutageForm
            feeders={feeders.data ?? []}
            causes={causes.data ?? []}
            initial={editing === 'new' ? null : editing}
            onSubmit={save}
            onCancel={() => setEditing(null)}
          />
        </Modal>
      )}

      {deleting && (
        <Modal title="Delete outage?" onClose={() => setDeleting(null)}>
          <p>
            {deleting.feederCode}, started {fmtDateTime(deleting.startedAt)}, {fmtNumber(deleting.customersInterrupted)}{' '}
            customers. This cannot be undone.
          </p>
          {deleteError && (
            <div className="notice error" role="alert">
              {deleteError}
            </div>
          )}
          <div className="form-actions">
            <button type="button" onClick={() => setDeleting(null)}>
              Cancel
            </button>
            <button type="button" className="danger" onClick={confirmDelete}>
              Delete
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
