-- The year a feeder's main line equipment went into service. Equipment age is
-- an input to the outage-risk model.
--
-- Rows that already exist get a placeholder year so the column can be
-- NOT NULL; `npm run db:seed` replaces them with the generated values.

ALTER TABLE grid.feeder
  ADD COLUMN install_year integer NOT NULL DEFAULT 1990
  CHECK (install_year BETWEEN 1900 AND 2100);

ALTER TABLE grid.feeder ALTER COLUMN install_year DROP DEFAULT;
