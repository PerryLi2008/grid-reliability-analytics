# Grid Reliability Analytics

A full-stack web application for electric distribution engineers: reliability indices, outage records, feeder load forecasting with a capacity screen, a feeder outage-risk model, and smart-meter data quality. Built with **React**, **Node.js (Express)** and **PostgreSQL**.

All data is synthetic and generated from a fixed seed. It describes no real utility, feeder or customer.

## What it does

| Area | What an engineer can do |
|---|---|
| **Dashboard** | See system SAIDI, SAIFI and CAIDI (IEEE 1366) for a year against the same period a year earlier, with or without major event days. See which months, causes and feeders drive the result. |
| **Feeders** | Search and sort all feeders by reliability and loading. Open a feeder for its history. |
| **Load forecast** | Forecast a feeder's monthly peak (Holt-Winters) with a prediction interval and a backtest. Add a what-if (a new block load, extra growth) and see when the feeder reaches its planning threshold and rating. |
| **Risk** | See feeders ranked by the chance of a sustained outage in the coming month (gradient-boosted trees), with the inputs that drive each score, the feeder's own historical rate beside it, and a held-out test of the model against that rate. |
| **Outages** | Filter, sort and page through outage events. Create, edit and delete them, with validation in the browser and on the server. |
| **Meter data** | Check smart-meter interval coverage and observed energy as of any data delivery, see what a later delivery added or corrected, and inspect one meter's hourly readings with its gaps. |
| **Data import** | Load outage events from CSV. Every row is validated; rejected rows are reported with the reason. A dry run validates without writing. |
| **Methods** | Read how every number is calculated. |

## Stack

| Layer | Technology |
|---|---|
| Front end | React 19, React Router, Recharts, Vite |
| Back end | Node.js, Express 5, zod (request validation), node-postgres |
| Database | PostgreSQL: tables, constraints, a view and a SQL function; plain-SQL migrations |
| Tests | `node:test` and supertest (server), Vitest and React Testing Library (client) |
| Tooling | npm workspaces, ESLint, GitHub Actions, Docker |

```mermaid
flowchart LR
    B[Browser<br/>React single-page app] -- "JSON over HTTP /api" --> A[Express API<br/>routes, validation]
    A --> S[Services<br/>SQL queries]
    S --> M[Modeling<br/>indices, forecast, capacity, outage risk]
    S --> D[(PostgreSQL<br/>schema: grid)]
    C[CSV file] -- "extract, validate, load" --> A
```

## Quick start

Needs Node.js 20.19 or later and PostgreSQL 14 or later.

**1. Create a database role and two databases** (the second is for the tests):

```sql
CREATE ROLE grid_app LOGIN PASSWORD 'change-me';
CREATE DATABASE grid_reliability OWNER grid_app;
CREATE DATABASE grid_reliability_test OWNER grid_app;
```

**2. Configure, install and load the demo data:**

```bash
cp .env.example .env        # then set the password in DATABASE_URL
npm install
npm run db:seed             # runs migrations, then loads the synthetic data set
```

**3. Run it:**

```bash
npm run dev                 # API on :4000, React dev server on http://localhost:5173
```

Or run the production build, where Express serves the built React app on one port:

```bash
npm run build && npm start  # http://localhost:4000
```

To publish a copy safely, set `READ_ONLY_DEMO=true`. The API then refuses every request that would change data (a CSV dry run still works) and the UI turns its write controls off.

With Docker instead of a local PostgreSQL:

```bash
docker compose up --build
docker compose exec app node server/scripts/seed.js
```

## Scripts

| Command | Does |
|---|---|
| `npm run dev` | API with file watching plus the Vite dev server |
| `npm run build` | Builds the React app into `client/dist` |
| `npm start` | Runs the API in production mode; serves `client/dist` if present |
| `npm run db:migrate` | Applies any SQL migrations not yet applied |
| `npm run db:seed` | Migrates, then **replaces** all data with the demo data set |
| `npm test` | Server tests, then client tests |
| `npm run test:tz -w server` | Server tests under two time zones (UTC and America/Chicago) |
| `npm run lint` | ESLint over both workspaces |

## Project layout

```
db/migrations/          SQL migrations, applied in file-name order
server/
  src/app.js            Express app: middleware, API router, static files
  src/routes/api.js     Endpoints and their request schemas
  src/services/         One module per area; all SQL lives here
  src/modeling/         Pure functions: indices, major event days, Holt-Winters, capacity,
                        gradient boosting, outage risk
  src/etl/              CSV parsing and row validation (pure, unit-tested)
  src/lib/              Error type and handler; shared outage business rules
  src/seed/             Deterministic synthetic data generator and loader
  test/                 Unit tests and API tests against a real test database
client/
  src/pages/            One component per screen
  src/components/       Shared UI: tables, tiles, modal, outage form
  src/charts/           Recharts wrappers
  src/hooks/useApi.js   Data-fetching hook
docs/DESIGN.md          Design document
```

## API

All endpoints are under `/api` and return JSON. Errors have one shape: `{ "error": { "code", "message", "details" } }`.

| Method and path | Purpose |
|---|---|
| `GET /health` | Liveness check, including the database |
| `GET /meta` | Extent of the data: dates, years, customers served |
| `GET /reliability/summary` | System indices for a year next to the prior year |
| `GET /reliability/monthly` | Indices by month, for the system or one feeder |
| `GET /reliability/causes` | SAIDI contribution by cause |
| `GET /reliability/feeders` | Indices per feeder |
| `GET /reliability/major-event-days` | Thresholds per year and the days above them |
| `GET /feeders`, `GET /feeders/:id` | Feeder list and detail, with loading |
| `GET /feeders/:id/forecast` | Peak-load forecast, what-if and capacity screen |
| `GET /risk/feeders` | Feeders ranked by outage risk for the coming month, with drivers and a held-out test |
| `GET /outages` | Filtered, sorted, paged outage list |
| `POST /outages`, `PUT /outages/:id`, `DELETE /outages/:id` | Create, update, delete an outage |
| `POST /imports/outages` | Validate and load a CSV (`dry_run` to validate only) |
| `GET /imports`, `GET /imports/:id/rejects` | Import history and rejected rows |
| `GET /meter-data/deliveries` | Meter data deliveries |
| `GET /meter-data/coverage` | Coverage and observed energy as of a delivery, by scope |
| `GET /meter-data/compare` | What changed between two deliveries |
| `GET /meter-data/meters/:id/intervals` | Every interval for one meter, gaps included |

Reliability endpoints accept `year` and `exclude_med=true|false`. See [docs/DESIGN.md](docs/DESIGN.md) for parameters and design reasoning.

## Outage-risk model

For each feeder the model predicts the chance of at least one sustained outage in the coming month. It is gradient boosting with one-split decision trees and log-loss, written in plain JavaScript in `server/src/modeling/gradientBoosting.js` (no library) and fitted from the database on each request.

- **Inputs:** overhead and underground line miles, equipment age, sustained outages in the prior 12 months, calendar month. Each row is built only from months before the one it predicts.
- **Explanations:** one-split trees make the score a sum of one effect per input, so each input's contribution to a feeder's score is exact, with no approximation.
- **Test:** the latest 12 months (432 feeder-months) are held out and the model is fitted on the 35 months before them. The benchmark is each feeder's own historical outage rate.

| Held-out result on the demo data | Model | Historical rate |
|---|---|---|
| Log-loss (lower is better) | 0.600 | 0.603 |
| Brier score (lower is better) | 0.206 | 0.207 |
| AUC (higher is better) | 0.708 | 0.682 |

The model ranks feeders better than the benchmark. Its probabilities are only marginally better: the log-loss difference is -0.003 with a standard error of 0.009, which is inside the noise for a test set of this size. **These figures show the method working on synthetic data. They say nothing about accuracy on a real system.** The generator has an equipment-age threshold and a seasonal pattern built in for the model to find.

## Tests

```bash
npm test
```

- **Server (76 tests):** unit tests for the modeling and ETL functions (including the boosting algorithm and the rule that a prediction only uses earlier months), and API tests that run every endpoint against a real PostgreSQL test database loaded with a small data set whose expected results are worked out by hand in the test file.
- **Client (21 tests):** formatters, the sortable table, the KPI tile, the outage form (validation, payload, server errors) and the risk page's driver ranking.

The API tests rebuild the test database on each run and refuse to run against a database whose name does not end in `_test`.

## License

MIT. See [LICENSE](LICENSE).

---

Built with AI pair-programming assistance (Claude Code).
