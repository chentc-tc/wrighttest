ALTER TABLE "InstanceSettings"
  ADD COLUMN "sessionLimit" INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN "sessionUserLimit" INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN "sessionIdleMinutes" INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN "sessionMaxMinutes" INTEGER NOT NULL DEFAULT 20,
  ADD COLUMN "sessionRevision" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "valid_session_limits" CHECK ("sessionUserLimit" BETWEEN 1 AND "sessionLimit"),
  ADD CONSTRAINT "valid_session_timeouts" CHECK (
    "sessionIdleMinutes" BETWEEN 1 AND "sessionMaxMinutes" AND "sessionMaxMinutes" <= 35791
  );
