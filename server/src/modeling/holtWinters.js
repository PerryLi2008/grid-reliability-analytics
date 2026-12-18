/**
 * Additive Holt-Winters (triple exponential smoothing) for a seasonal series.
 *
 * The series is described by three states that are updated at every point:
 *
 *   level    l_t = a (y_t - s_{t-m}) + (1 - a)(l_{t-1} + b_{t-1})
 *   trend    b_t = b (l_t - l_{t-1}) + (1 - b) b_{t-1}
 *   season   s_t = g (y_t - l_t)     + (1 - g) s_{t-m}
 *
 * and the h-step forecast is  l_n + h b_n + s_{n+h-m}.  The smoothing weights
 * (a, b, g) are chosen by a grid search that minimises the one-step-ahead
 * squared error. Reference: Hyndman & Athanasopoulos, "Forecasting: Principles
 * and Practice" (3rd ed.), sections 8.3 and 8.7.
 */

const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

const ALPHAS = [0.05, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95];
const BETAS = [0.01, 0.05, 0.1, 0.2, 0.3];
const GAMMAS = [0.05, 0.1, 0.2, 0.3, 0.5];

/** Run the recursions once for fixed weights and return the end state. */
function smooth(y, m, alpha, beta, gamma) {
  // Start values from the first two seasons: the trend is the change between
  // their means, the level is walked back to just before the first point, and
  // the seasonal terms are the average detrended deviation for each position.
  const mean1 = mean(y.slice(0, m));
  const mean2 = mean(y.slice(m, 2 * m));
  let trend = (mean2 - mean1) / m;
  let level = mean1 - trend * ((m - 1) / 2 + 1);
  const season = Array.from({ length: m }, (_, i) => {
    const offset = trend * (i - (m - 1) / 2);
    return (y[i] - (mean1 + offset) + (y[i + m] - (mean2 + offset))) / 2;
  });

  let sse = 0;
  const residuals = [];
  for (let t = 0; t < y.length; t += 1) {
    const i = t % m;
    const error = y[t] - (level + trend + season[i]);
    residuals.push(error);
    sse += error * error;

    const previousLevel = level;
    level = alpha * (y[t] - season[i]) + (1 - alpha) * (level + trend);
    trend = beta * (level - previousLevel) + (1 - beta) * trend;
    season[i] = gamma * (y[t] - level) + (1 - gamma) * season[i];
  }
  return { alpha, beta, gamma, level, trend, season, sse, residuals };
}

/**
 * Fit the model. Needs at least two full seasons of history.
 * @param {number[]} y  observations in time order
 * @param {number} m    season length (12 for monthly data)
 */
export function fitHoltWinters(y, m = 12) {
  if (y.length < 2 * m) {
    throw new RangeError(`Holt-Winters needs at least ${2 * m} observations, got ${y.length}`);
  }
  let best = null;
  for (const alpha of ALPHAS) {
    for (const beta of BETAS) {
      for (const gamma of GAMMAS) {
        const fit = smooth(y, m, alpha, beta, gamma);
        if (!best || fit.sse < best.sse) best = fit;
      }
    }
  }
  // Three weights are estimated, so they come out of the degrees of freedom.
  const sigma = Math.sqrt(best.sse / Math.max(1, y.length - 3));
  return { ...best, m, n: y.length, sigma };
}

/**
 * Forecast `horizon` steps ahead with a prediction interval.
 *
 * The interval uses the closed-form forecast variance of the additive model
 * (FPP3 table 8.8). That formula is written for the state-space weights, which
 * relate to the classic ones above by beta' = alpha * beta and
 * gamma' = gamma * (1 - alpha).
 *
 * @param {ReturnType<typeof fitHoltWinters>} fit
 * @param {number} horizon
 * @param {number} z  normal quantile; 1.2816 gives an 80% interval
 */
export function forecastHoltWinters(fit, horizon, z = 1.2816) {
  const { level, trend, season, m, n, sigma, alpha } = fit;
  const betaS = alpha * fit.beta;
  const gammaS = fit.gamma * (1 - alpha);

  const points = [];
  for (let h = 1; h <= horizon; h += 1) {
    const mean_ = level + h * trend + season[(n + h - 1) % m];
    const k = Math.floor((h - 1) / m);
    const variance =
      sigma ** 2 *
      (1 +
        (h - 1) * (alpha ** 2 + alpha * betaS * h + (betaS ** 2 / 6) * h * (2 * h - 1)) +
        gammaS * k * (2 * alpha + gammaS + betaS * m * (k + 1)));
    const halfWidth = z * Math.sqrt(variance);
    points.push({ h, mean: mean_, lower: mean_ - halfWidth, upper: mean_ + halfWidth });
  }
  return points;
}

/** Mean absolute percentage error, in percent. */
export function mape(actual, predicted) {
  const terms = actual.map((a, i) => Math.abs((a - predicted[i]) / a));
  return 100 * mean(terms);
}

/**
 * Hold out the last season, fit on the rest, and score the forecast against
 * what actually happened. The seasonal-naive forecast ("same month last year")
 * is the benchmark a useful model has to beat.
 */
export function backtest(y, m = 12) {
  if (y.length < 3 * m) return null;
  const train = y.slice(0, -m);
  const actual = y.slice(-m);
  const model = forecastHoltWinters(fitHoltWinters(train, m), m).map((p) => p.mean);
  const naive = train.slice(-m);
  return {
    holdout: m,
    mapeModel: mape(actual, model),
    mapeSeasonalNaive: mape(actual, naive),
  };
}
