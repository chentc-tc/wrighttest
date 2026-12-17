ALTER TABLE "InstanceSettings"
  ADD COLUMN "runLimit" INTEGER NOT NULL DEFAULT 3 CHECK ("runLimit" BETWEEN 1 AND 16),
  ADD COLUMN "runRevision" INTEGER NOT NULL DEFAULT 0;
INSERT INTO "InstanceSettings" ("id","activeLocale","updatedAt")
  VALUES (1,'zh-CN',CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING;
CREATE INDEX "open_run_permits" ON "RunResourcePermit" ("runId") WHERE "finishedAt" IS NULL;
ALTER TABLE "RunResourcePermit" ADD COLUMN "caseIsolation" BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX "case_permits" ON "RunResourcePermit" ("resourceId") WHERE "caseIsolation";
