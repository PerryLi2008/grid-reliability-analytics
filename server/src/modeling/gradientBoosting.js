/**
 * Gradient-boosted decision trees for a yes/no outcome, with one-split trees
 * ("stumps").
 *
 * The model keeps a score F(x) in log-odds, so the predicted probability is
 * p = 1 / (1 + exp(-F)). It starts at the log-odds of the overall rate and is
 * built up in rounds. Each round looks at the gradient of the log-loss for
 * every row,
 *
 *   g_i = y_i - p_i            (how far the current prediction is off)
 *   h_i = p_i (1 - p_i)        (curvature of the loss)
 *
 * and adds the one-split tree that reduces the loss most: a feature, a
 * threshold, and a value for each side. The value of a side is the Newton
 * step  sum(g) / (sum(h) + l2),  shrunk by the learning rate.
 *
 * Because every tree splits on a single feature, the finished model is a sum
 * of per-feature step functions: F(x) = base + f_1(x_1) + ... + f_k(x_k).
 * There are no interactions, and each feature's part of a score can be read
 * off exactly. Reference: Friedman, "Greedy function approximation: a
 * gradient boosting machine" (2001); the Newton step follows Friedman, Hastie
 * and Tibshirani, "Additive logistic regression" (2000).
 */

export const sigmoid = (z) => 1 / (1 + Math.exp(-z));

const sum = (values) => values.reduce((a, b) => a + b, 0);

/**
 * Fit the model.
 *
 * @param {number[][]} X  one row of feature values per observation
 * @param {number[]} y    outcomes, 0 or 1
 * @param {object} [options]
 * @param {number} [options.rounds]        number of trees
 * @param {number} [options.learningRate]  share of each tree's step that is kept
 * @param {number} [options.minLeaf]       fewest rows allowed on one side of a split
 * @param {number} [options.l2]            penalty that pulls leaf values toward zero
 */
export function fitBoostedStumps(X, y, { rounds = 300, learningRate = 0.05, minLeaf = 20, l2 = 1 } = {}) {
  const n = X.length;
  if (n === 0 || y.length !== n) {
    throw new RangeError('Boosting needs at least one row, and one outcome per row');
  }
  const width = X[0].length;

  // Kept inside (0, 1) so the starting log-odds is finite when every outcome
  // is the same.
  const rate = Math.min(1 - 1e-6, Math.max(1e-6, sum(y) / n));
  const base = Math.log(rate / (1 - rate));

  // Row order by each feature, worked out once: a split search is then one
  // pass over the rows per feature.
  const order = Array.from({ length: width }, (_, j) =>
    Array.from({ length: n }, (_, i) => i).sort((a, b) => X[a][j] - X[b][j]),
  );

  const score = new Array(n).fill(base);
  const g = new Array(n);
  const h = new Array(n);
  const stumps = [];

  for (let round = 0; round < rounds; round += 1) {
    let G = 0;
    let H = 0;
    for (let i = 0; i < n; i += 1) {
      const p = sigmoid(score[i]);
      g[i] = y[i] - p;
      h[i] = p * (1 - p);
      G += g[i];
      H += h[i];
    }

    const unsplit = (G * G) / (H + l2);
    let best = null;
    for (let j = 0; j < width; j += 1) {
      const rows = order[j];
      let gLeft = 0;
      let hLeft = 0;
      for (let k = 0; k < n - 1; k += 1) {
        const i = rows[k];
        gLeft += g[i];
        hLeft += h[i];
        const here = X[i][j];
        const next = X[rows[k + 1]][j];
        // A threshold can only sit between two different values.
        if (here === next || k + 1 < minLeaf || n - k - 1 < minLeaf) continue;
        const gRight = G - gLeft;
        const hRight = H - hLeft;
        const gain = (gLeft * gLeft) / (hLeft + l2) + (gRight * gRight) / (hRight + l2) - unsplit;
        if (!best || gain > best.gain) {
          best = {
            gain,
            feature: j,
            threshold: (here + next) / 2,
            left: (learningRate * gLeft) / (hLeft + l2),
            right: (learningRate * gRight) / (hRight + l2),
          };
        }
      }
    }
    // No split improves the fit any further.
    if (!best || best.gain <= 1e-12) break;

    const { feature, threshold, left, right } = best;
    stumps.push({ feature, threshold, left, right });
    for (let i = 0; i < n; i += 1) score[i] += X[i][feature] <= threshold ? left : right;
  }

  // Average effect of each feature over the training rows. Contributions are
  // reported against these averages, so a contribution of zero means "the
  // same as a typical training row".
  const model = { base, width, stumps, featureMeans: new Array(width).fill(0) };
  for (const x of X) {
    const effects = featureEffects(model, x);
    for (let j = 0; j < width; j += 1) model.featureMeans[j] += effects[j] / n;
  }
  model.intercept = base + sum(model.featureMeans);
  model.settings = { rounds, learningRate, minLeaf, l2 };
  return model;
}

/** Sum of the trees that split on each feature, for one row. */
function featureEffects(model, x) {
  const effects = new Array(model.width).fill(0);
  for (const stump of model.stumps) {
    effects[stump.feature] += x[stump.feature] <= stump.threshold ? stump.left : stump.right;
  }
  return effects;
}

/**
 * Each feature's contribution to a row's score, in log-odds, measured against
 * the average training row. `model.intercept` plus the contributions is the
 * row's score exactly, because the model has no interactions.
 */
export function contributions(model, x) {
  return featureEffects(model, x).map((effect, j) => effect - model.featureMeans[j]);
}

export function predictLogOdds(model, x) {
  return model.base + sum(featureEffects(model, x));
}

export function predictProbability(model, x) {
  return sigmoid(predictLogOdds(model, x));
}

// ---- Scores for probability forecasts ---------------------------------------

/** Mean negative log-likelihood. Lower is better; 0.693 is a coin flip. */
export function logLoss(y, p) {
  const clip = (value) => Math.min(1 - 1e-12, Math.max(1e-12, value));
  return -sum(y.map((outcome, i) => Math.log(outcome ? clip(p[i]) : 1 - clip(p[i])))) / y.length;
}

/** Mean squared error of the probabilities. Lower is better. */
export function brierScore(y, p) {
  return sum(y.map((outcome, i) => (p[i] - outcome) ** 2)) / y.length;
}

/**
 * Area under the ROC curve: the chance that a row with the outcome is scored
 * above a row without it (a tie counts as half). 0.5 is no better than
 * chance. Null when the outcomes are all the same.
 */
export function auc(y, p) {
  const positives = sum(y);
  const negatives = y.length - positives;
  if (positives === 0 || negatives === 0) return null;

  const rows = y.map((outcome, i) => ({ outcome, p: p[i] })).sort((a, b) => a.p - b.p);
  let rankSum = 0;
  for (let start = 0; start < rows.length; ) {
    let end = start;
    while (end + 1 < rows.length && rows[end + 1].p === rows[start].p) end += 1;
    // Tied rows share the average of the ranks they span (ranks start at 1).
    const rank = (start + end) / 2 + 1;
    for (let k = start; k <= end; k += 1) if (rows[k].outcome) rankSum += rank;
    start = end + 1;
  }
  return (rankSum - (positives * (positives + 1)) / 2) / (positives * negatives);
}
