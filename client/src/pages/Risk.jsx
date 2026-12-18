import { Link } from 'react-router-dom';
import { AsyncBoundary, DataTable, KpiTile, Meter } from '../components/common.jsx';
import { fmtMonth, fmtMonthShort, fmtNumber } from '../format.js';
import { useApi } from '../hooks/useApi.js';

/**
 * The inputs that move a feeder's score most, largest effect first. The
 * calendar month is left out because it is the same for every feeder in the
 * list, and effects under 5% either way are too small to call drivers.
 */
export function topDrivers(drivers, limit = 3) {
  return drivers
    .filter((driver) => driver.key !== 'calendarMonth' && Math.abs(driver.logOdds) >= 0.05)
    .sort((a, b) => Math.abs(b.logOdds) - Math.abs(a.logOdds))
    .slice(0, limit);
}

/** "Equipment age: 45 yr", "Overhead line: 28.2 mi", "Outages in the prior 12 months: 18" */
export function driverText(driver) {
  const value = fmtNumber(driver.value, driver.unit === 'mi' ? 1 : 0);
  return `${driver.label}: ${value}${driver.unit ? ` ${driver.unit}` : ''}`;
}

/** Whether the held-out log-loss difference is more than noise, in words. */
export function verdict({ mean, standardError }) {
  if (Math.abs(mean) < 2 * standardError) {
    return 'That is less than two standard errors, so this test set cannot tell the two apart on log-loss.';
  }
  return mean < 0
    ? 'That is more than two standard errors in the model\u2019s favour.'
    : 'That is more than two standard errors in favour of the historical rate.';
}

function Drivers({ drivers }) {
  const top = topDrivers(drivers);
  if (top.length === 0) return <span className="muted">Close to a typical feeder</span>;
  return (
    <ul className="drivers">
      {top.map((driver) => (
        <li key={driver.key}>
          <span aria-hidden="true">{driver.logOdds > 0 ? '▲' : '▼'}</span> {driverText(driver)}{' '}
          <span className="muted">
            {driver.logOdds > 0 ? 'raises' : 'lowers'} odds ×{fmtNumber(driver.oddsMultiplier, 2)}
          </span>
        </li>
      ))}
    </ul>
  );
}

const pct = (share) => `${fmtNumber(100 * share, 0)}%`;

export default function Risk() {
  const risk = useApi('/risk/feeders');
  const r = risk.data;
  const test = r?.evaluation;
  const season = r?.feeders[0]?.drivers.find((driver) => driver.key === 'calendarMonth');

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Outage risk</h1>
          <div className="muted">
            {r &&
              `Chance of at least one sustained outage in ${fmtMonth(r.predictedMonth)} · from outage history ${fmtMonth(r.history.from)} – ${fmtMonth(r.history.to)}`}
          </div>
        </div>
      </div>

      <AsyncBoundary {...risk} hasData={Boolean(r)}>
        {r && (
          <div className="stack">
            <section className="card">
              <div className="card-header">
                <div>
                  <h2>Feeders ranked by risk</h2>
                  <div className="muted small">
                    Drivers compare a feeder with a typical feeder-month: ×1.50 means odds of an outage one and a half
                    times as high, ×0.50 half as high.
                    {season &&
                      ` The season applies to every feeder alike: ${fmtMonthShort(r.predictedMonth)} multiplies the odds by ×${fmtNumber(season.oddsMultiplier, 2)}.`}
                  </div>
                </div>
              </div>
              <DataTable
                sortable
                initialSort={{ key: 'probability', descending: true }}
                rowKey={(row) => row.feederId}
                rows={r.feeders}
                columns={[
                  { key: 'rank', header: 'Rank', numeric: true },
                  { key: 'code', header: 'Feeder', render: (row) => <Link to={`/feeders/${row.feederId}`}>{row.code}</Link> },
                  { key: 'substationName', header: 'Substation' },
                  { key: 'probability', header: 'Outage risk', render: (row) => <Meter pct={100 * row.probability} /> },
                  {
                    key: 'historicalRate',
                    header: 'Historical rate',
                    render: (row) => (
                      <>
                        {pct(row.historicalRate)}{' '}
                        <span className="muted small">
                          {row.monthsWithOutage} of {r.history.months} months
                        </span>
                      </>
                    ),
                  },
                  {
                    key: 'drivers',
                    header: 'Main drivers',
                    wrap: true,
                    sortValue: (row) => Math.max(...row.drivers.map((driver) => Math.abs(driver.logOdds))),
                    render: (row) => <Drivers drivers={row.drivers} />,
                  },
                ]}
              />
            </section>

            <section className="card">
              <div className="card-header">
                <div>
                  <h2>How well does it predict?</h2>
                  <div className="muted small">
                    The latest 12 months ({fmtMonth(test.test.from)} – {fmtMonth(test.test.to)}) were held out. The model
                    was fitted on {fmtMonth(test.train.from)} – {fmtMonth(test.train.to)} and scored on the{' '}
                    {fmtNumber(test.test.rows)} held-out feeder-months, {pct(test.test.outageRate)} of which had an
                    outage. The benchmark is each feeder&apos;s own historical rate.
                  </div>
                </div>
              </div>
              <div className="grid kpis">
                <KpiTile
                  label="Log-loss (lower is better)"
                  value={test.model.logLoss}
                  digits={3}
                  prior={test.baseline.logLoss}
                  priorLabel="vs historical rate"
                  note={`Historical rate: ${fmtNumber(test.baseline.logLoss, 3)}`}
                />
                <KpiTile
                  label="Brier score (lower is better)"
                  value={test.model.brier}
                  digits={3}
                  prior={test.baseline.brier}
                  priorLabel="vs historical rate"
                  note={`Historical rate: ${fmtNumber(test.baseline.brier, 3)}`}
                />
                <KpiTile
                  label="AUC, ranking quality (higher is better)"
                  value={test.model.auc}
                  digits={3}
                  prior={test.baseline.auc}
                  priorLabel="vs historical rate"
                  lowerIsBetter={false}
                  note={`Historical rate: ${fmtNumber(test.baseline.auc, 3)}`}
                />
              </div>
              <p className="small">
                Log-loss difference, model minus historical rate: {fmtNumber(test.logLossDifference.mean, 3)} ±{' '}
                {fmtNumber(test.logLossDifference.standardError, 3)} (one standard error). {verdict(test.logLossDifference)}
              </p>
              <p className="muted small">
                {r.model.name}: {r.model.trees} trees, learning rate {r.model.learningRate}, fixed settings with no
                tuning. The data is synthetic, so these figures show the method working, not accuracy on a real system.
                See <Link to="/methods">Methods</Link>.
              </p>
            </section>
          </div>
        )}
      </AsyncBoundary>
    </>
  );
}
