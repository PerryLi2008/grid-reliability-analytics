import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  LabelList,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { fmtDate, fmtMonth, fmtMonthShort, fmtNumber, fmtUtcHour } from '../format.js';

const TICK = { fill: 'var(--text-2)', fontSize: 12 };
const AXIS_LINE = { stroke: 'var(--axis)' };
const HOUR_MS = 3_600_000;

/** Tooltip body shared by every chart: a title and label/value rows. */
function TooltipBox({ title, rows }) {
  return (
    <div className="tooltip">
      <div className="tooltip-title">{title}</div>
      {rows.map(([label, value]) => (
        <div className="tooltip-row" key={label}>
          <span>{label}</span>
          <span>{value}</span>
        </div>
      ))}
    </div>
  );
}

export const INDEX_META = {
  saidi: { label: 'SAIDI', unit: 'min', digits: 1, long: 'Minutes of interruption per customer served' },
  saifi: { label: 'SAIFI', unit: '', digits: 3, long: 'Interruptions per customer served' },
  caidi: { label: 'CAIDI', unit: 'min', digits: 0, long: 'Average minutes to restore an interrupted customer' },
};

/** One column per month for the chosen reliability index. */
export function MonthlyIndexChart({ months, metric }) {
  const meta = INDEX_META[metric];
  const tooltip = ({ active, payload }) => {
    if (!active || !payload?.length) return null;
    const row = payload[0].payload;
    return (
      <TooltipBox
        title={fmtMonth(row.month)}
        rows={[
          [meta.label, `${fmtNumber(row[metric], meta.digits)} ${meta.unit}`],
          ['Sustained events', fmtNumber(row.events)],
        ]}
      />
    );
  };
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={months} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--grid)" />
        <XAxis dataKey="month" tickFormatter={fmtMonthShort} tickLine={false} axisLine={AXIS_LINE} tick={TICK} />
        <YAxis tickLine={false} axisLine={false} tick={TICK} width={48} />
        <Tooltip content={tooltip} cursor={{ fill: 'var(--hover)' }} />
        <Bar dataKey={metric} fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Horizontal bars, largest first: which causes drive system SAIDI. */
export function CauseChart({ causes }) {
  const tooltip = ({ active, payload }) => {
    if (!active || !payload?.length) return null;
    const row = payload[0].payload;
    return (
      <TooltipBox
        title={row.description}
        rows={[
          ['SAIDI', `${fmtNumber(row.saidi, 1)} min`],
          ['Share', `${fmtNumber(row.sharePct, 1)}%`],
          ['Sustained events', fmtNumber(row.events)],
        ]}
      />
    );
  };
  return (
    <ResponsiveContainer width="100%" height={Math.max(160, causes.length * 34 + 30)}>
      <BarChart data={causes} layout="vertical" margin={{ top: 4, right: 48, bottom: 0, left: 0 }}>
        <CartesianGrid horizontal={false} stroke="var(--grid)" />
        <XAxis type="number" tickLine={false} axisLine={false} tick={TICK} />
        <YAxis
          type="category"
          dataKey="description"
          width={210}
          tickLine={false}
          axisLine={AXIS_LINE}
          tick={{ fill: 'var(--text)', fontSize: 12 }}
        />
        <Tooltip content={tooltip} cursor={{ fill: 'var(--hover)' }} />
        <Bar dataKey="saidi" fill="var(--series-1)" radius={[0, 4, 4, 0]} maxBarSize={18} isAnimationActive={false}>
          <LabelList
            dataKey="saidi"
            position="right"
            formatter={(value) => fmtNumber(value, 1)}
            style={{ fill: 'var(--text)', fontSize: 12 }}
          />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/**
 * Monthly peak load: history, the forecast with its interval, an optional
 * what-if line, and the feeder's rating and planning threshold as limits.
 */
export function LoadForecastChart({ forecast }) {
  const { history, ratingMw, planningThresholdMw, scenario, assumptions } = forecast;
  const last = history[history.length - 1];
  const data = [
    ...history.slice(0, -1).map((point) => ({ month: point.month, actual: point.peakMw })),
    // The last actual point also starts the forecast lines, so they join up.
    {
      month: last.month,
      actual: last.peakMw,
      forecast: last.peakMw,
      scenario: scenario ? last.peakMw : undefined,
    },
    ...forecast.forecast.map((point) => ({
      month: point.month,
      forecast: point.peakMw,
      band: [point.lower, point.upper],
      scenario: point.scenarioMw ?? undefined,
    })),
  ];
  const values = data.flatMap((d) => [d.actual, d.forecast, d.scenario, ...(d.band ?? [])]).filter(Number.isFinite);
  const yMax = Math.ceil(Math.max(ratingMw, ...values) * 1.08);
  const yMin = Math.floor(Math.min(...values) * 0.9);
  const januaries = data.filter((d) => d.month.endsWith('-01')).map((d) => d.month);

  const tooltip = ({ active, payload }) => {
    if (!active || !payload?.length) return null;
    const row = payload[0].payload;
    const mw = (value) => `${fmtNumber(value, 2)} MW`;
    const rows = [];
    if (row.actual !== undefined) rows.push(['Actual peak', mw(row.actual)]);
    if (row.band) {
      rows.push(['Forecast', mw(row.forecast)]);
      rows.push([`${assumptions.intervalPct}% interval`, `${fmtNumber(row.band[0], 2)} – ${fmtNumber(row.band[1], 2)}`]);
      if (row.scenario !== undefined) rows.push(['What-if', mw(row.scenario)]);
    }
    const shown = row.scenario ?? row.forecast ?? row.actual;
    rows.push(['Loading', `${fmtNumber((100 * shown) / ratingMw, 0)}% of rating`]);
    return <TooltipBox title={fmtMonth(row.month)} rows={rows} />;
  };

  return (
    <>
      <div className="legend">
        <span className="legend-item">
          <span className="legend-key" /> Actual monthly peak
        </span>
        <span className="legend-item">
          <span className="legend-key dashed" /> Forecast
        </span>
        <span className="legend-item">
          <span className="legend-key band" /> {assumptions.intervalPct}% interval
        </span>
        {scenario && (
          <span className="legend-item">
            <span className="legend-key scenario" /> What-if
          </span>
        )}
        <span className="legend-item">
          <span className="legend-key reference" /> Limits
        </span>
      </div>
      <ResponsiveContainer width="100%" height={320}>
        <ComposedChart data={data} margin={{ top: 20, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--grid)" />
          <XAxis
            dataKey="month"
            ticks={januaries}
            tickFormatter={(month) => month.slice(0, 4)}
            tickLine={false}
            axisLine={AXIS_LINE}
            tick={TICK}
          />
          <YAxis domain={[yMin, yMax]} tickLine={false} axisLine={false} tick={TICK} width={48} unit=" MW" />
          <Tooltip content={tooltip} cursor={{ stroke: 'var(--axis)' }} />
          <Area dataKey="band" stroke="none" fill="var(--series-1)" fillOpacity={0.14} isAnimationActive={false} activeDot={false} />
          <ReferenceLine
            y={ratingMw}
            stroke="var(--text-2)"
            strokeWidth={1.5}
            strokeDasharray="6 4"
            label={{ value: `Rating ${fmtNumber(ratingMw, 1)} MW`, position: 'insideTopLeft', fill: 'var(--text-2)', fontSize: 12 }}
          />
          <ReferenceLine
            y={planningThresholdMw}
            stroke="var(--text-2)"
            strokeWidth={1.5}
            strokeDasharray="6 4"
            label={{
              value: `Planning threshold ${fmtNumber(planningThresholdMw, 1)} MW`,
              position: 'insideBottomLeft',
              fill: 'var(--text-2)',
              fontSize: 12,
            }}
          />
          <Line dataKey="actual" stroke="var(--series-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line dataKey="forecast" stroke="var(--series-1)" strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
          {scenario && (
            <Line dataKey="scenario" stroke="var(--series-2)" strokeWidth={2} dot={false} isAnimationActive={false} />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </>
  );
}

/** Share of expected meter intervals that have a reading, per UTC day. */
export function DailyCoverageChart({ daily }) {
  const tooltip = ({ active, payload }) => {
    if (!active || !payload?.length) return null;
    const row = payload[0].payload;
    return (
      <TooltipBox
        title={`${fmtDate(row.date)} (UTC)`}
        rows={[
          ['Coverage', `${fmtNumber(row.coveragePct, 1)}%`],
          ['Intervals read', `${fmtNumber(row.observedIntervals)} of ${fmtNumber(row.expectedIntervals)}`],
          ['Observed energy', `${fmtNumber(row.energyWh / 1000, 1)} kWh`],
        ]}
      />
    );
  };
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={daily} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--grid)" />
        <XAxis
          dataKey="date"
          tickFormatter={(date) => fmtDate(date).replace(/, \d{4}$/, '')}
          tickLine={false}
          axisLine={AXIS_LINE}
          tick={TICK}
          minTickGap={16}
        />
        <YAxis domain={[0, 100]} tickLine={false} axisLine={false} tick={TICK} width={48} unit="%" />
        <Tooltip content={tooltip} cursor={{ fill: 'var(--hover)' }} />
        <Bar dataKey="coveragePct" fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/**
 * Hourly readings for one meter. The line breaks wherever there is no
 * reading and the gap is shaded, so a missing interval can never be mistaken
 * for a reading of zero.
 */
export function MeterIntervalChart({ intervals }) {
  const data = intervals.map((interval, i) => ({
    t: new Date(interval.intervalStart).getTime(),
    energyWh: interval.energyWh,
    deliveryId: interval.deliveryId,
    // A reading with no neighbour on either side has no line segment to sit
    // on, so it gets a dot.
    isolated:
      interval.energyWh !== null &&
      (intervals[i - 1]?.energyWh ?? null) === null &&
      (intervals[i + 1]?.energyWh ?? null) === null,
  }));
  const gaps = [];
  for (const point of data) {
    if (point.energyWh !== null) continue;
    const open = gaps[gaps.length - 1];
    if (open && open.to === point.t) open.to = point.t + HOUR_MS;
    else gaps.push({ from: point.t, to: point.t + HOUR_MS });
  }
  const start = data[0].t;
  const end = data[data.length - 1].t + HOUR_MS;
  const midnights = [];
  for (let t = Math.ceil(start / (24 * HOUR_MS)) * 24 * HOUR_MS; t < end; t += 24 * HOUR_MS) midnights.push(t);

  const tooltip = ({ active, payload }) => {
    if (!active || !payload?.length) return null;
    const row = payload[0].payload;
    return (
      <TooltipBox
        title={fmtUtcHour(row.t)}
        rows={
          row.energyWh === null
            ? [['Reading', 'No reading']]
            : [
                ['Reading', `${fmtNumber(row.energyWh)} Wh`],
                ['From delivery', `#${row.deliveryId}`],
              ]
        }
      />
    );
  };
  const dot = ({ cx, cy, payload, index }) =>
    payload.isolated ? <circle key={index} cx={cx} cy={cy} r={3} fill="var(--series-1)" /> : <g key={index} />;

  return (
    <>
      <div className="legend">
        <span className="legend-item">
          <span className="legend-key" /> Hourly energy (Wh)
        </span>
        <span className="legend-item">
          <span className="legend-key gap" /> No reading
        </span>
      </div>
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--grid)" />
          <XAxis
            dataKey="t"
            type="number"
            domain={[start, end]}
            ticks={midnights}
            tickFormatter={(t) => fmtDate(new Date(t).toISOString().slice(0, 10)).replace(/, \d{4}$/, '')}
            tickLine={false}
            axisLine={AXIS_LINE}
            tick={TICK}
            minTickGap={24}
          />
          <YAxis tickLine={false} axisLine={false} tick={TICK} width={56} />
          <Tooltip content={tooltip} cursor={{ stroke: 'var(--axis)' }} />
          {gaps.map((gap) => (
            <ReferenceArea key={gap.from} x1={gap.from} x2={gap.to} fill="var(--axis)" fillOpacity={0.3} stroke="none" />
          ))}
          <Line
            dataKey="energyWh"
            stroke="var(--series-1)"
            strokeWidth={2}
            dot={dot}
            activeDot={{ r: 4 }}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </>
  );
}
