import { useEffect, useState } from 'react';
import { fmtNumber, pctChange } from '../format.js';

/** Shows a loading line or an error instead of `children` until data is ready. */
export function AsyncBoundary({ loading, error, hasData, children }) {
  if (error) {
    return (
      <div className="notice error" role="alert">
        {error.message}
      </div>
    );
  }
  if (!hasData) return <p className="muted">{loading ? 'Loading…' : 'No data.'}</p>;
  return children;
}

/**
 * One headline number, optionally with its change against a comparison value.
 * `lowerIsBetter` decides whether a fall is shown as good or bad.
 */
export function KpiTile({ label, value, digits = 1, unit, prior, priorLabel, lowerIsBetter = true, note }) {
  const change = prior === undefined ? null : pctChange(value, prior);
  let delta = null;
  if (change !== null) {
    const flat = Math.abs(change) < 0.05;
    const improved = lowerIsBetter ? change < 0 : change > 0;
    const arrow = flat ? '→' : change > 0 ? '▲' : '▼';
    delta = (
      <div className={`delta ${flat ? '' : improved ? 'good' : 'bad'}`}>
        {arrow} {fmtNumber(Math.abs(change), 1)}% <span className="muted">{priorLabel}</span>
      </div>
    );
  }
  return (
    <div className="card">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">
        {typeof value === 'number' ? fmtNumber(value, digits) : value}
        {unit && <span className="kpi-unit">{unit}</span>}
      </div>
      {delta}
      {note && <div className="muted small">{note}</div>}
    </div>
  );
}

/**
 * A titled card for a chart. When `columns` and `rows` are given it offers a
 * "Show table" switch, so every chart's numbers can also be read as text.
 */
export function ChartCard({ title, subtitle, actions, columns, rows, children }) {
  const [showTable, setShowTable] = useState(false);
  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2>{title}</h2>
          {subtitle && <div className="muted small">{subtitle}</div>}
        </div>
        <div className="card-actions">
          {actions}
          {columns && (
            <button type="button" className="link small" onClick={() => setShowTable((v) => !v)}>
              {showTable ? 'Show chart' : 'Show table'}
            </button>
          )}
        </div>
      </div>
      {showTable ? <DataTable columns={columns} rows={rows} scroll /> : children}
    </section>
  );
}

/**
 * A plain table driven by column definitions:
 *   { key, header, numeric?, wrap?, render?(row), sortValue?(row) }
 * With `sortable`, clicking a header sorts the rows in the browser.
 */
export function DataTable({
  columns,
  rows,
  rowKey,
  sortable = false,
  initialSort = null,
  scroll = false,
  empty = 'No rows.',
}) {
  const [sort, setSort] = useState(initialSort);
  let shown = rows;
  if (sortable && sort) {
    const column = columns.find((c) => c.key === sort.key);
    const valueOf = column.sortValue ?? ((row) => row[column.key]);
    shown = [...rows].sort((a, b) => {
      const [x, y] = [valueOf(a), valueOf(b)];
      const result = typeof x === 'string' ? x.localeCompare(y) : (x ?? -Infinity) - (y ?? -Infinity);
      return sort.descending ? -result : result;
    });
  }
  const toggle = (key) =>
    setSort((current) => ({ key, descending: current?.key === key ? !current.descending : true }));

  return (
    <div className={`table-wrap ${scroll ? 'scroll' : ''}`}>
      <table>
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                className={column.numeric ? 'num' : undefined}
                aria-sort={
                  sort?.key === column.key ? (sort.descending ? 'descending' : 'ascending') : undefined
                }
              >
                {sortable && column.header ? (
                  <button type="button" onClick={() => toggle(column.key)}>
                    {column.header}
                    {sort?.key === column.key ? (sort.descending ? ' ↓' : ' ↑') : ''}
                  </button>
                ) : (
                  column.header
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="muted">
                {empty}
              </td>
            </tr>
          )}
          {shown.map((row, index) => (
            <tr key={rowKey ? rowKey(row) : index}>
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={[column.numeric && 'num', column.wrap && 'wrap'].filter(Boolean).join(' ') || undefined}
                >
                  {column.render ? column.render(row) : row[column.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A share of a limit as a bar plus the number. `warnAt` and `critAt` colour
 * the bar; pair it with a tag in words where the status matters.
 */
export function Meter({ pct, warnAt = Infinity, critAt = Infinity, digits = 0 }) {
  if (pct === null || pct === undefined) return <span className="muted">–</span>;
  const level = pct >= critAt ? 'critical' : pct >= warnAt ? 'warning' : '';
  return (
    <span className="meter">
      <span className="meter-track" aria-hidden="true">
        <span className={`meter-fill ${level}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
      </span>
      {fmtNumber(pct, digits)}%
    </span>
  );
}

/** Feeder loading status in words, so the meaning never rests on colour alone. */
export function LoadingTag({ pct }) {
  if (pct === null || pct === undefined) return null;
  if (pct >= 100) return <span className="tag critical">Over rating</span>;
  if (pct >= 90) return <span className="tag warning">Above planning threshold</span>;
  return <span className="tag good">Within limits</span>;
}

/** A dialog over the page. Escape or a click on the backdrop closes it. */
export function Modal({ title, onClose, wide = false, children }) {
  useEffect(() => {
    const onKey = (event) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** A group of buttons where exactly one is pressed. */
export function Segmented({ options, value, onChange, label }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
