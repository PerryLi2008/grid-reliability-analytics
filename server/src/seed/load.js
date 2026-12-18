import { withTransaction } from '../db.js';

/**
 * Replace everything in the grid schema with the given data set, in one
 * transaction. Bulk rows go in as arrays through unnest(), which is one
 * round trip per table instead of one per row.
 */
export async function loadDataset(data) {
  return withTransaction(async (client) => {
    await client.query(`
      TRUNCATE grid.meter_reading, grid.meter_delivery, grid.meter,
               grid.import_reject, grid.import_batch, grid.outage_event,
               grid.feeder_load_monthly, grid.feeder, grid.cause_code, grid.substation
      RESTART IDENTITY CASCADE`);

    await client.query(
      `INSERT INTO grid.substation (code, name, region)
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[])`,
      [
        data.substations.map((s) => s.code),
        data.substations.map((s) => s.name),
        data.substations.map((s) => s.region),
      ],
    );
    await client.query(
      `INSERT INTO grid.cause_code (cause_code, description, category)
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[])`,
      [
        data.causes.map((c) => c.cause_code),
        data.causes.map((c) => c.description),
        data.causes.map((c) => c.category),
      ],
    );
    await client.query(
      `INSERT INTO grid.feeder
              (substation_id, code, voltage_kv, customers_served, rating_mva, circuit_miles, overhead_pct,
               install_year)
       SELECT s.substation_id, u.code, u.kv, u.customers, u.rating, u.miles, u.overhead, u.install_year
         FROM unnest($1::text[], $2::text[], $3::numeric[], $4::int[], $5::numeric[], $6::numeric[], $7::numeric[],
                     $8::int[])
              AS u (substation_code, code, kv, customers, rating, miles, overhead, install_year)
         JOIN grid.substation s ON s.code = u.substation_code
        ORDER BY u.code`,
      [
        data.feeders.map((f) => f.substationCode),
        data.feeders.map((f) => f.code),
        data.feeders.map((f) => f.voltage_kv),
        data.feeders.map((f) => f.customers_served),
        data.feeders.map((f) => f.rating_mva),
        data.feeders.map((f) => f.circuit_miles),
        data.feeders.map((f) => f.overhead_pct),
        data.feeders.map((f) => f.install_year),
      ],
    );
    await client.query(
      `INSERT INTO grid.feeder_load_monthly (feeder_id, month, peak_mw, energy_mwh)
       SELECT f.feeder_id, u.month, u.peak, u.energy
         FROM unnest($1::text[], $2::date[], $3::numeric[], $4::numeric[])
              AS u (code, month, peak, energy)
         JOIN grid.feeder f USING (code)`,
      [
        data.loads.map((l) => l.feederCode),
        data.loads.map((l) => l.month),
        data.loads.map((l) => l.peak_mw),
        data.loads.map((l) => l.energy_mwh),
      ],
    );
    await client.query(
      `INSERT INTO grid.outage_event
              (feeder_id, cause_code, started_at, restored_at, customers_interrupted, notes, source)
       SELECT f.feeder_id, u.cause, u.started, u.restored, u.customers, u.notes, 'seed'
         FROM unnest($1::text[], $2::text[], $3::timestamptz[], $4::timestamptz[], $5::int[], $6::text[])
              AS u (code, cause, started, restored, customers, notes)
         JOIN grid.feeder f USING (code)
        ORDER BY u.started`,
      [
        data.outages.map((o) => o.feederCode),
        data.outages.map((o) => o.cause_code),
        data.outages.map((o) => o.started_at),
        data.outages.map((o) => o.restored_at),
        data.outages.map((o) => o.customers_interrupted),
        data.outages.map((o) => o.notes),
      ],
    );

    // Smart-meter data is optional, so small test data sets can leave it out.
    const meters = data.meters ?? [];
    const deliveries = data.deliveries ?? [];
    await client.query(
      `INSERT INTO grid.meter (feeder_id, serial)
       SELECT f.feeder_id, u.serial
         FROM unnest($1::text[], $2::text[]) AS u (code, serial)
         JOIN grid.feeder f USING (code)
        ORDER BY u.serial`,
      [meters.map((m) => m.feederCode), meters.map((m) => m.serial)],
    );
    let readings = 0;
    for (const delivery of deliveries) {
      const inserted = await client.query(
        `INSERT INTO grid.meter_delivery (label, received_at, window_start, window_end)
         VALUES ($1, $2, $3, $4) RETURNING delivery_id`,
        [delivery.label, delivery.received_at, delivery.window_start, delivery.window_end],
      );
      await client.query(
        `INSERT INTO grid.meter_reading (meter_id, interval_start, delivery_id, energy_wh)
         SELECT m.meter_id, u.interval_start, $4, u.energy_wh
           FROM unnest($1::text[], $2::timestamptz[], $3::int[]) AS u (serial, interval_start, energy_wh)
           JOIN grid.meter m USING (serial)`,
        [
          delivery.readings.map((r) => r.serial),
          delivery.readings.map((r) => r.interval_start),
          delivery.readings.map((r) => r.energy_wh),
          inserted.rows[0].delivery_id,
        ],
      );
      readings += delivery.readings.length;
    }

    return {
      meters: meters.length,
      meterReadings: readings,
      substations: data.substations.length,
      feeders: data.feeders.length,
      loads: data.loads.length,
      outages: data.outages.length,
    };
  });
}
