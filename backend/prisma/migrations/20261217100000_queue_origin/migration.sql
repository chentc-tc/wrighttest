BEGIN;
-- Add without a volatile default first. Completed runs have no reliable origin.
ALTER TABLE "TestRun" ADD COLUMN "queuedAt" TIMESTAMP(3);
UPDATE "TestRun" SET "queuedAt" = "startedAt" WHERE status = 'PENDING';
ALTER TABLE "TestRun" ALTER COLUMN "queuedAt"
  SET DEFAULT date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC');
COMMIT;
