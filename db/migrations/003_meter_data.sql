-- Smart-meter interval data, kept as delivered.
--
-- The source system sends readings in deliveries. A later delivery may add
-- intervals that were missing or correct a value sent earlier. Nothing is ever
-- updated or deleted here: every delivery's rows stay as raw history, and the
-- reported value for an interval is the one from the latest delivery that
-- contains it.
--
-- Two rules the model enforces by its shape:
--   * A reading of 0 Wh is an observation. An interval with no reading has no
--     row. The two are never confused and missing energy is never estimated.
--   * Energy is whole watt-hours (integer), so sums are exact.

CREATE TABLE grid.meter (
    meter_id  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    feeder_id integer NOT NULL REFERENCES grid.feeder,
    serial    text NOT NULL UNIQUE
);
CREATE INDEX meter_feeder_idx ON grid.meter (feeder_id);

-- delivery_id rises with arrival order, so "as of delivery N" means
-- "using deliveries 1..N".
CREATE TABLE grid.meter_delivery (
    delivery_id  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    label        text NOT NULL,
    received_at  timestamptz NOT NULL,
    window_start timestamptz NOT NULL,
    window_end   timestamptz NOT NULL,   -- exclusive
    CONSTRAINT delivery_window_order CHECK (window_end > window_start)
);

CREATE TABLE grid.meter_reading (
    meter_id       integer NOT NULL REFERENCES grid.meter,
    interval_start timestamptz NOT NULL,
    delivery_id    integer NOT NULL REFERENCES grid.meter_delivery,
    energy_wh      integer NOT NULL CHECK (energy_wh >= 0),
    PRIMARY KEY (meter_id, interval_start, delivery_id),
    -- Intervals are whole UTC hours.
    CONSTRAINT reading_on_the_hour
        CHECK (date_trunc('hour', interval_start AT TIME ZONE 'UTC') = interval_start AT TIME ZONE 'UTC')
);

-- The reported reading per meter and interval as of a delivery: the row from
-- the latest delivery, up to and including the given one, that has it.
CREATE FUNCTION grid.meter_reading_as_of(p_delivery_id integer)
RETURNS TABLE (meter_id integer, interval_start timestamptz, energy_wh integer, delivery_id integer)
LANGUAGE sql STABLE AS $$
    SELECT DISTINCT ON (r.meter_id, r.interval_start)
           r.meter_id, r.interval_start, r.energy_wh, r.delivery_id
      FROM grid.meter_reading r
     WHERE r.delivery_id <= p_delivery_id
     ORDER BY r.meter_id, r.interval_start, r.delivery_id DESC
$$;
