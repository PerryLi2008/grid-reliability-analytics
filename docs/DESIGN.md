# Grid Reliability Analytics: Design Document

| | |
|---|---|
| Status | Version 1.0, implemented |
| Stack | React 19, Node.js with Express 5, PostgreSQL |
| Data | Synthetic only |

## 1. Purpose

Distribution engineers answer the same questions every month and every planning cycle:

- How reliable was the system, and is it getting better or worse?
- Which feeders and which causes account for the minutes customers spent without power?
- Which feeders will run out of capacity, and when? What if a large new load connects?
- Can the meter data behind an energy report be trusted, and what changed since the last delivery?

These are usually answered with spreadsheets and one-off queries. This application puts the data, the calculations and the screens in one place, with each calculation written once, tested, and explained to the user.

### Goals

- Standard, checkable calculations: IEEE 1366 indices and major event days, a documented forecast model with a backtest.
- Data that is validated before it is stored, with rejected input reported instead of dropped.
- Honest reporting of incomplete data: a missing value is shown as missing.
- A small code base that a new developer can read in an afternoon.

### Out of scope

- Authentication and user roles. See section 9.
- Real-time feeds. Data arrives by seed script, form entry or CSV import.
- Power-flow analysis. The capacity screen compares forecast peak load with a thermal rating; it does not model voltage or contingencies.

## 2. Architecture

```mermaid
flowchart TB
    subgraph Browser
        P[Pages] --> H[useApi hook]
        P --> CH[Charts]
        H --> AC[api.js fetch wrapper]
    end
    AC -- "HTTP JSON" --> R
    subgraph "Node.js process"
        R[routes/api.js<br/>zod schemas] --> SV[services<br/>SQL]
        SV --> MD[modeling<br/>pure functions]
        R --> EH[error handler]
        SV --> ETL[etl<br/>CSV validation]
    end
    SV -- "parameterized SQL" --> DB[(PostgreSQL)]
```

The server has three layers, and each has one job:

| Layer | Job | Knows about |
|---|---|---|
| `routes` | Parse and validate the request, call a service, send the response | HTTP |
| `services` | Fetch and write data, combine it with modeling results | SQL |
| `modeling`, `etl`, `lib` | Calculate and validate | Neither HTTP nor SQL |

The third layer is pure functions. They take plain values and return plain values, so they are tested without a database or a server. This is where the engineering logic lives.

In development the React dev server (Vite) proxies `/api` to Express. In production one Node.js process serves both the API and the built React files, so there is one thing to deploy and no cross-origin configuration.

## 3. Data model

All objects are in the `grid` schema.

```mermaid
erDiagram
    substation ||--o{ feeder : has
    feeder ||--o{ outage_event : "interrupted by"
    feeder ||--o{ feeder_load_monthly : "loaded by"
    feeder ||--o{ meter : serves
    cause_code ||--o{ outage_event : classifies
    import_batch ||--o{ outage_event : loaded
    import_batch ||--o{ import_reject : rejected
    meter ||--o{ meter_reading : reports
    meter_delivery ||--o{ meter_reading : carries

    substation { int substation_id PK
                 text code UK
                 text name
                 text region }
    feeder { int feeder_id PK
             int substation_id FK
             text code UK
             numeric voltage_kv
             int customers_served
             numeric rating_mva
             numeric circuit_miles
             numeric overhead_pct }
    outage_event { bigint outage_id PK
                   int feeder_id FK
                   text cause_code FK
                   timestamptz started_at
                   timestamptz restored_at
                   int customers_interrupted
                   text source }
    feeder_load_monthly { int feeder_id PK
                          date month PK
                          numeric peak_mw
                          numeric energy_mwh }
    import_batch { int import_batch_id PK
                   text filename
                   int rows_loaded
                   int rows_rejected }
    import_reject { int import_batch_id PK
                    int row_number PK
                    jsonb raw
                    text_array reasons }
    meter { int meter_id PK
            int feeder_id FK
            text serial UK }
    meter_delivery { int delivery_id PK
                     timestamptz received_at
                     timestamptz window_start
                     timestamptz window_end }
    meter_reading { int meter_id PK
                    timestamptz interval_start PK
                    int delivery_id PK
                    int energy_wh }
```

### Rules the database enforces

The database is the last line of defence, so rules that must never be broken are constraints, not application code:

- `outage_event`: restoration after start; at least one customer; one event per feeder per start time (`UNIQUE (feeder_id, started_at)`), which is what makes a CSV re-import harmless.
- `feeder_load_monthly.month` is always the first day of a month.
- `meter_reading.interval_start` is a whole UTC hour; `energy_wh` is a non-negative integer.

### Derived data is not stored

- `grid.v_outage` adds duration, the sustained flag (longer than 5 minutes), customer-minutes and the local outage date to each event. Every reliability query reads this view, so those definitions exist in one place.
- `grid.meter_reading_as_of(delivery_id)` returns the reported reading for each meter and interval as of a delivery: the row from the latest delivery that has it.
- Indices, thresholds, forecasts and coverage are computed on request. At this data size a request takes a few milliseconds, and nothing can go stale.

### Meter readings are append-only

A later delivery never updates an earlier row. It adds rows with its own `delivery_id`. This gives three properties for free:

1. The report "as of delivery 1" can be reproduced after delivery 2 arrives.
2. The difference between two deliveries is a query, not a log that someone had to remember to write.
3. A reading of `0` and no reading at all cannot be confused: one is a row, the other is the absence of a row.

### Time zones

- Timestamps are `timestamptz` and travel as ISO 8601 with an offset.
- An outage belongs to the **US Eastern local day** it started on, because reliability reporting follows the utility's calendar.
- Meter intervals and meter days are **UTC**, because that is how interval data is delivered and it keeps every day at 24 hours across daylight-saving changes.
- The server tests run under two time zones to catch code that depends on the machine's local zone.

## 4. API

### Conventions

- Resource paths under `/api`, JSON in and out, standard status codes: `200`, `201` with a `Location` header, `204`, `400`, `404`, `409`, `422`.
- Query parameters and request bodies are `snake_case`; response fields are `camelCase`.
- Every request is checked against a zod schema before any work is done.
- One error shape:

```json
{
  "error": {
    "code": "validation_error",
    "message": "Request failed validation",
    "details": [{ "field": "restored_at", "message": "Restoration must be after the start time" }]
  }
}
```

`details` names fields, so the React form can put each message next to its input.

### Endpoints

| Endpoint | Parameters | Notes |
|---|---|---|
| `GET /reliability/summary` | `year`, `exclude_med` | The latest year is usually partial, so the comparison period is cut at the same calendar day of the prior year |
| `GET /reliability/monthly` | `year`, `exclude_med`, `feeder_id` | Quiet months are returned as zero, not left out |
| `GET /reliability/causes` | `year`, `exclude_med` | Sorted by SAIDI contribution |
| `GET /reliability/feeders` | `year`, `exclude_med` | Feeder indices on the feeder's own customer count, plus its contribution to system SAIDI |
| `GET /feeders/:id/forecast` | `horizon` (1–60), `added_mw`, `start_month`, `growth_pct` | Returns history, forecast with interval, what-if series, backtest and capacity screen |
| `GET /outages` | `feeder_id`, `cause_code`, `from`, `to`, `sort`, `order`, `page`, `page_size` | `sort` is checked against a fixed list before it reaches SQL |
| `POST /outages`, `PUT /outages/:id` | body | Shape check, then business rules, then database constraints |
| `POST /imports/outages` | `filename`, `csv`, `dry_run` | See section 6 |
| `GET /meter-data/coverage` | `as_of`, `substation_id`, `feeder_id` | Totals, per-day series and per-meter rows share one scope |
| `GET /meter-data/compare` | `from`, `to`, scope | Intervals added, corrected and unchanged; energy change |

### Validation happens three times, on purpose

| Where | What | Why |
|---|---|---|
| Browser | Required fields, order of times, customer count | Fast feedback for the user |
| API | The same rules, plus existence of feeder and cause | The browser cannot be trusted |
| Database | Constraints | Protects the data from any client, including a script |

The business rules for an outage are one function, `lib/outageRules.js`, called by both the REST endpoint and the CSV import. A record is judged the same way whichever door it comes in.

## 5. Analytics

### 5.1 Reliability indices

IEEE 1366, sustained interruptions only (longer than 5 minutes):

```
SAIFI = customers interrupted / customers served
SAIDI = customer-minutes interrupted / customers served
CAIDI = SAIDI / SAIFI
```

### 5.2 Major event days

A storm can account for most of a year's SAIDI. The IEEE 1366 "2.5 beta" method separates those days so the underlying trend is visible. For each reporting year, over the five years before it:

```
alpha = mean of ln(daily SAIDI)               days with zero SAIDI left out
beta  = standard deviation of ln(daily SAIDI)
T_MED = exp(alpha + 2.5 * beta)
```

A day with system SAIDI above `T_MED` is a major event day. Every reliability endpoint accepts `exclude_med`. The first year in a data set has no history and is scored against itself; the API marks this with `basis: "same-year"`.

### 5.3 Peak-load forecast

Monthly feeder peaks have a trend and a strong yearly pattern. Additive Holt-Winters smoothing models exactly that with three states (level, trend, 12 seasonal terms) and three weights. It was chosen because it fits the data's shape, needs no external regressors, is cheap to fit, and can be explained in a paragraph.

- **Fitting:** a grid search over the three weights minimises one-step-ahead squared error.
- **Uncertainty:** an 80% prediction interval from the model's closed-form forecast variance, which widens with the horizon.
- **Backtest:** the last 12 months are held out, the model is fitted to the rest, and its MAPE is reported next to the MAPE of the seasonal-naive forecast ("same month last year"). A model that cannot beat that benchmark is not worth using, so the user sees both.

### 5.4 Capacity screen

Rating in MW = rating in MVA × 0.95 power factor. The screen reports the first forecast month at or above 90% of rating (the planning threshold) and the first at or above 100%. A what-if applies extra compound growth and/or a block load from a start month, then runs the same screen.

### 5.5 Meter data coverage

```
expected intervals = meters in scope × hours in the window
coverage           = intervals with a reading / expected intervals
observed energy    = sum of readings received, in whole Wh
```

Energy is stored and summed as integer watt-hours and converted to kWh only for display, so totals are exact. Gaps are never filled with estimates. An energy total is always shown beside its coverage, because 98% coverage means the total understates consumption by an unknown amount.

## 6. Data pipelines

### CSV outage import

```mermaid
flowchart LR
    F[CSV text] --> X[Extract<br/>parse, check columns]
    X --> V[Validate each row<br/>codes, timestamps, rules, duplicates]
    V -- valid --> L[Load in one transaction]
    V -- rejected --> J[import_reject<br/>row number + reasons]
    L --> O[(outage_event)]
    L --> B[(import_batch)]
```

| Property | How |
|---|---|
| Nothing is silently dropped | Every rejected row is stored with its row number, raw values and all reasons |
| All or nothing | Valid rows, the batch record and the rejects are written in one transaction |
| Safe to re-run | Rows already stored are detected as duplicates; the unique constraint backs this up |
| Try before writing | `dry_run: true` validates and reports, and writes nothing |
| Testable | `validateOutageRows` is a pure function that receives its reference data as arguments |

### Seed data

`server/src/seed/` generates the demo data from a seeded random number generator, so every run produces the same rows: 6 substations, 36 feeders, 59 months of load, about 1,360 outages including ten storm days, and 216 meters with two deliveries of hourly readings (about 71,500 rows). Bulk rows are inserted with `unnest()` arrays: one statement per table.

## 7. Front end

- **Structure:** one component per page under `pages/`; shared pieces under `components/` and `charts/`. Pages own their filter state; there is no global store because no state is shared between pages.
- **Data fetching:** one hook, `useApi(path, params)`. It re-fetches when the URL changes, keeps the previous data on screen while loading, and aborts a superseded request so a slow old response cannot overwrite a newer one.
- **Charts:** Recharts, styled through CSS custom properties so light and dark themes share one set of components. Each chart has a tooltip and a "Show table" switch that presents the same numbers as text.
- **Accessibility:** status is never carried by colour alone (tags carry words; deltas carry arrows); form errors are announced; tables use real `<table>` markup with `aria-sort`.
- **Responsive:** CSS grid with `auto-fit` columns; the sidebar becomes a top bar under 820 px.

## 8. Quality

| Practice | Detail |
|---|---|
| Unit tests | Modeling and ETL functions, with expected values worked out by hand |
| API tests | Every endpoint, through HTTP, against a real PostgreSQL test database |
| Component tests | Outage form, table sorting, KPI tile |
| Hand-checkable fixture | The test data set is small enough that each expected number is derived in a comment beside it |
| Time zones | Server suite runs under `TZ=UTC` and `TZ=America/Chicago` |
| Safety | The test reset refuses any database whose name does not end in `_test` |
| Lint | ESLint, including the React hooks rules |
| CI | GitHub Actions: lint, both test suites against a PostgreSQL service, production build |

## 9. Security and operations

- **SQL injection:** every value is a bind parameter. The one dynamic fragment, the sort column, comes from a fixed lookup table.
- **Input limits:** request bodies are capped at 2 MB, CSV files at 5,000 rows, page size at 100.
- **Headers:** `helmet` sets a content security policy and related headers.
- **Secrets:** the database URL comes from the environment; `.env` is git-ignored.
- **Read-only demo mode:** with `READ_ONLY_DEMO=true` one middleware refuses every request that is not a read (`403 read_only`), except a CSV dry run, which writes nothing. The rule is enforced on the server; the UI only hides its write controls to match. This is what makes a public copy safe without logins.
- **Authentication is not implemented.** In an enterprise setting the application would sit behind the organisation's single sign-on, with the user's identity recorded on writes and write endpoints limited by role.
- **Operations:** `/api/health` checks the database; requests are logged with status and duration; the server closes connections cleanly on `SIGTERM`; migrations are plain SQL files tracked in a table.

## 10. Decisions and alternatives

| Decision | Alternatives considered | Reason |
|---|---|---|
| SQL written by hand with `node-postgres` | An ORM (Prisma, Sequelize) | The queries are analytical (filtered aggregates, lateral joins, `DISTINCT ON`). They are clearer in SQL, and an ORM would be bypassed for most of them. |
| Compute indices on request | Materialized views, nightly summary tables | Requests take milliseconds at this size and results are never stale. Summary tables are the next step when the data grows. |
| Holt-Winters | ARIMA, regression on weather, machine-learning models | Fits trend-plus-season data, needs no extra inputs, and is explainable. The backtest shows whether it earns its place. |
| Forecast model in JavaScript | A Python service | One runtime to deploy. A Python service becomes worthwhile when models need its libraries. |
| Append-only meter readings | Update rows in place | Keeps history reproducible and makes "what changed" a query. |
| Plain JavaScript with JSDoc | TypeScript | Fewer moving parts for a small code base. TypeScript is the natural next step as it grows. |
| `fetch` in a small hook | A data-fetching library | Six screens with independent data do not need a cache layer. |
| Plain CSS with custom properties | A component library or CSS framework | Small bundle, full control of chart and table styling, themes in one file. |
| One process serves API and UI | Separate static hosting | One artifact to deploy; no cross-origin setup. |

## 11. Limitations and next steps

- No authentication or audit of who changed what.
- Customers served per feeder is a single current value; a real system tracks it over time.
- The capacity screen uses a thermal rating only.
- Meter data covers one two-week window for a sample of meters.
- Next: single sign-on and roles; scheduled ingestion in place of manual CSV upload; weather-normalised load forecasting; summary tables for larger data; end-to-end browser tests.
