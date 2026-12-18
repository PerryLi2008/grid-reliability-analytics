-- Derived outage measures used by every reliability query.
--
-- duration_min      minutes from start to restoration
-- is_sustained      IEEE 1366 counts only interruptions longer than 5 minutes
-- customer_minutes  customers interrupted x duration (CMI)
-- outage_date       the local calendar day the interruption began; IEEE 1366
--                   books a whole interruption to the day it started

CREATE VIEW grid.v_outage AS
SELECT o.outage_id,
       o.feeder_id,
       f.code                                   AS feeder_code,
       f.substation_id,
       o.cause_code,
       o.started_at,
       o.restored_at,
       o.customers_interrupted,
       o.notes,
       o.source,
       d.duration_min,
       d.duration_min > 5                       AS is_sustained,
       o.customers_interrupted * d.duration_min AS customer_minutes,
       (o.started_at AT TIME ZONE 'America/New_York')::date AS outage_date
  FROM grid.outage_event o
  JOIN grid.feeder f USING (feeder_id)
 CROSS JOIN LATERAL (
       SELECT EXTRACT(EPOCH FROM (o.restored_at - o.started_at)) / 60.0 AS duration_min
 ) d;
