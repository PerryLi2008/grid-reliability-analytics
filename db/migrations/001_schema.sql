-- Core tables for the reliability analytics application.
-- All objects live in the "grid" schema so the app can share a database
-- with other tools without name clashes.

CREATE SCHEMA IF NOT EXISTS grid;

CREATE TABLE grid.substation (
    substation_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code          text NOT NULL UNIQUE,
    name          text NOT NULL UNIQUE,
    region        text NOT NULL
);

CREATE TABLE grid.feeder (
    feeder_id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    substation_id    integer NOT NULL REFERENCES grid.substation,
    code             text NOT NULL UNIQUE,
    voltage_kv       numeric(5,1) NOT NULL CHECK (voltage_kv > 0),
    customers_served integer NOT NULL CHECK (customers_served > 0),
    rating_mva       numeric(6,2) NOT NULL CHECK (rating_mva > 0),
    circuit_miles    numeric(6,1) NOT NULL CHECK (circuit_miles > 0),
    overhead_pct     numeric(5,2) NOT NULL CHECK (overhead_pct BETWEEN 0 AND 100)
);
CREATE INDEX feeder_substation_idx ON grid.feeder (substation_id);

CREATE TABLE grid.cause_code (
    cause_code  text PRIMARY KEY,
    description text NOT NULL,
    category    text NOT NULL
);

-- One row per CSV import run (the ETL audit trail).
CREATE TABLE grid.import_batch (
    import_batch_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    filename        text NOT NULL,
    received_at     timestamptz NOT NULL DEFAULT now(),
    rows_total      integer NOT NULL,
    rows_loaded     integer NOT NULL,
    rows_rejected   integer NOT NULL
);

-- Rows that failed validation, kept with the reason so the source can be fixed.
CREATE TABLE grid.import_reject (
    import_batch_id integer NOT NULL REFERENCES grid.import_batch ON DELETE CASCADE,
    row_number      integer NOT NULL,
    raw             jsonb NOT NULL,
    reasons         text[] NOT NULL,
    PRIMARY KEY (import_batch_id, row_number)
);

CREATE TABLE grid.outage_event (
    outage_id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    feeder_id             integer NOT NULL REFERENCES grid.feeder,
    cause_code            text NOT NULL REFERENCES grid.cause_code,
    started_at            timestamptz NOT NULL,
    restored_at           timestamptz NOT NULL,
    customers_interrupted integer NOT NULL CHECK (customers_interrupted > 0),
    notes                 text,
    source                text NOT NULL DEFAULT 'manual'
                          CHECK (source IN ('manual', 'import', 'seed')),
    import_batch_id       integer REFERENCES grid.import_batch ON DELETE SET NULL,
    created_at            timestamptz NOT NULL DEFAULT now(),
    updated_at            timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT outage_restored_after_start CHECK (restored_at > started_at),
    -- One event per feeder per start time: makes CSV re-imports idempotent.
    CONSTRAINT outage_feeder_start_uniq UNIQUE (feeder_id, started_at)
);
CREATE INDEX outage_started_idx ON grid.outage_event (started_at);
CREATE INDEX outage_cause_idx ON grid.outage_event (cause_code);

-- Monthly peak demand and energy per feeder: the input to the load forecast.
CREATE TABLE grid.feeder_load_monthly (
    feeder_id  integer NOT NULL REFERENCES grid.feeder,
    month      date NOT NULL CHECK (EXTRACT(DAY FROM month) = 1),
    peak_mw    numeric(8,3) NOT NULL CHECK (peak_mw >= 0),
    energy_mwh numeric(12,1) NOT NULL CHECK (energy_mwh >= 0),
    PRIMARY KEY (feeder_id, month)
);
