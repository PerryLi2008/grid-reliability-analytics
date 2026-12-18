/**
 * Apply a planner's what-if to a baseline monthly peak forecast.
 *
 * growthPct  extra annual load growth on top of the fitted trend, compounded
 *            monthly from the first forecast month
 * addedMw    a block load (a new large customer, for example) that connects
 *            in `startMonth` and stays connected
 *
 * @param {{month: string, peakMw: number}[]} baseline  months as 'YYYY-MM'
 */
export function applyScenario(baseline, { growthPct = 0, addedMw = 0, startMonth = null } = {}) {
  return baseline.map((point, i) => {
    const grown = point.peakMw * (1 + growthPct / 100) ** ((i + 1) / 12);
    const connected = addedMw !== 0 && (startMonth === null || point.month >= startMonth);
    return { month: point.month, peakMw: grown + (connected ? addedMw : 0) };
  });
}

/**
 * Find when a load series first reaches the planning threshold and the
 * feeder's full rating. A month is null when the series never gets there.
 */
export function capacityCheck(series, ratingMw, planningThreshold = 0.9) {
  const firstAtOrAbove = (limit) => series.find((p) => p.peakMw >= limit)?.month ?? null;
  const peak = series.reduce((max, p) => (p.peakMw > max.peakMw ? p : max), series[0]);
  return {
    planningTriggerMonth: firstAtOrAbove(ratingMw * planningThreshold),
    overloadMonth: firstAtOrAbove(ratingMw),
    peakMonth: peak.month,
    peakLoadingPct: (100 * peak.peakMw) / ratingMw,
  };
}
