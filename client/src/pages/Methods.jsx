export default function Methods() {
  return (
    <div className="prose">
      <h1>Methods</h1>
      <p className="muted">How each number in this application is calculated.</p>

      <h2>Reliability indices (IEEE 1366)</h2>
      <p>
        Only sustained interruptions count: those longer than 5 minutes. A whole interruption is booked to the local
        calendar day (US Eastern) on which it began.
      </p>
      <code className="formula">
        {`SAIFI = customers interrupted / customers served
SAIDI = customer-minutes interrupted / customers served
CAIDI = SAIDI / SAIFI`}
      </code>
      <p>
        System figures divide by all customers served. Feeder figures divide by the feeder&apos;s own customers, so a
        small feeder with one long outage can rank worst even though it adds little to the system total.
      </p>

      <h2>Major event days</h2>
      <p>
        A storm can account for most of a year&apos;s SAIDI and hide the trend in day-to-day performance. The IEEE 1366
        &quot;2.5 beta&quot; method sets a threshold for each reporting year from the five years before it:
      </p>
      <code className="formula">
        {`alpha = mean of ln(daily SAIDI)        (days with zero SAIDI left out)
beta  = standard deviation of ln(daily SAIDI)
T_MED = exp(alpha + 2.5 * beta)`}
      </code>
      <p>
        A day whose system SAIDI is above T_MED is a major event day. The dashboard can report indices with or without
        those days. The first year in the data has no earlier history, so it is scored against itself.
      </p>

      <h2>Peak load forecast</h2>
      <p>
        Monthly feeder peaks are forecast with additive Holt-Winters smoothing, which tracks a level, a trend and a
        12-month seasonal pattern. The three smoothing weights are chosen by a grid search that minimises the
        one-step-ahead squared error. The shaded band is an 80% prediction interval from the model&apos;s closed-form
        forecast variance.
      </p>
      <p>
        Each forecast is backtested: the last 12 months are held out, the model is fitted to the rest, and its error
        (MAPE) is shown next to the error of the simplest reasonable forecast, &quot;the same month last year&quot;.
      </p>

      <h2>Capacity screen</h2>
      <p>
        A feeder&apos;s rating in MVA is converted to MW at a power factor of 0.95. The screen reports the first forecast
        month that reaches 90% of rating (the planning threshold) and the first that reaches the rating itself. A
        what-if adds a block load from a chosen month, extra annual growth, or both, and the screen is run again on the
        result.
      </p>

      <h2>Feeder outage risk</h2>
      <p>
        The Risk page estimates, for each feeder, the chance of at least one sustained outage in the coming month. The
        inputs are the feeder&apos;s overhead and underground line miles, the age of its equipment, the number of
        sustained outages in the 12 months before, and the calendar month. Every input for a month comes from earlier
        months or is known ahead of time, so a prediction never sees the month it predicts.
      </p>
      <p>
        The model is a set of gradient-boosted decision trees. It starts from the overall outage rate and adds 300
        very small trees one at a time. Each tree asks one yes-or-no question about one input (for example, &quot;is
        the equipment older than 41 years?&quot;) and moves the score up or down a little to correct what the trees
        before it still get wrong. Because every tree uses a single input, the final score is a sum of one effect per
        input: that is why the page can say exactly how much each input raised or lowered a feeder&apos;s odds, and
        the steps in those effects let the model follow a threshold that a straight-line model would smooth over.
      </p>
      <p>
        The model is tested on the most recent 12 months, which are held out while it is fitted on the months before
        them. Its predictions are compared with the simplest reasonable benchmark: the share of a feeder&apos;s own
        earlier months that had an outage. Log-loss and the Brier score measure how good the probabilities are (lower
        is better); AUC measures how well feeders are ranked (0.5 is chance, 1 is perfect). The settings are fixed in
        advance and nothing is tuned on the test months.
      </p>
      <p>
        <strong>
          These results show the method working on synthetic data. They are not evidence of real-world accuracy.
        </strong>{' '}
        The data generator has an equipment-age threshold and a seasonal pattern built into it for the model to find.
        On real outage records the inputs, the size of the effects and the result against the benchmark would all have
        to be established again.
      </p>

      <h2>Meter data coverage</h2>
      <p>
        Smart-meter readings arrive in deliveries. A later delivery can add intervals that were missing or correct a
        value sent earlier. Every delivery is kept as received; the reported value for an interval is the one from the
        latest delivery that contains it.
      </p>
      <code className="formula">
        {`expected intervals = meters in scope x hours in the window
coverage           = intervals with a reading / expected intervals
observed energy    = sum of readings received (whole Wh)`}
      </code>
      <p>
        A reading of 0 Wh is an observation; an interval with no reading is a gap. Gaps are never estimated, so an
        energy total is always shown with the coverage it rests on. Meter days are UTC days, which keeps every day at
        24 hours across daylight-saving changes.
      </p>

      <h2>Data</h2>
      <p>
        All data in this application is synthetic and generated from a fixed random seed. It describes no real utility,
        feeder or customer.
      </p>
    </div>
  );
}
