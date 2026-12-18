const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 1234.5 -> "1,234.5". Null or undefined shows as an en dash. */
export function fmtNumber(value, digits = 0) {
  if (value === null || value === undefined || Number.isNaN(value)) return '–';
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** "2026-03" -> "Mar 2026" */
export function fmtMonth(month) {
  if (!month) return '–';
  return `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}

/** "2026-03" -> "Mar" */
export const fmtMonthShort = (month) => MONTHS[Number(month.slice(5, 7)) - 1];

/** "2026-11-30" -> "Nov 30, 2026" */
export function fmtDate(date) {
  if (!date) return '–';
  return `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}, ${date.slice(0, 4)}`;
}

/** { from: "2026-01-01", to: "2026-11-30" } -> "Jan 1 – Nov 30, 2026" */
export function fmtPeriod(period) {
  if (!period) return '';
  const start = fmtDate(period.from).replace(/, \d{4}$/, '');
  return `${start} – ${fmtDate(period.to)}`;
}

/** Timestamp in the viewer's own time zone, e.g. "Dec 1, 2026, 7:42 AM EST". */
export function fmtDateTime(iso) {
  if (!iso) return '–';
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

/** 125.4 minutes -> "2 h 05 min"; under an hour -> "42 min"; under ten -> "2.6 min" */
export function fmtDuration(minutes) {
  if (minutes === null || minutes === undefined) return '–';
  if (minutes < 10) return `${fmtNumber(minutes, 1)} min`;
  const whole = Math.round(minutes);
  if (whole < 60) return `${whole} min`;
  return `${Math.floor(whole / 60)} h ${String(whole % 60).padStart(2, '0')} min`;
}

/** Signed percentage change from `prior` to `current`, or null if undefined. */
export function pctChange(current, prior) {
  if (!prior) return null;
  return (100 * (current - prior)) / prior;
}

/** ISO timestamp -> value for <input type="datetime-local"> in local time. */
export function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Value of <input type="datetime-local"> -> ISO timestamp in UTC. */
export function fromLocalInput(value) {
  return value ? new Date(value).toISOString() : '';
}

/** Epoch milliseconds or ISO text -> "Nov 17, 2026 14:00 UTC" */
export function fmtUtcHour(value) {
  const iso = new Date(value).toISOString();
  return `${fmtDate(iso.slice(0, 10))} ${iso.slice(11, 16)} UTC`;
}
