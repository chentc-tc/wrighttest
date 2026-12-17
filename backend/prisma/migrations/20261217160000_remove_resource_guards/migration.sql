-- Stop old workers before upgrading. Retain only active capacity reservations.
BEGIN;
CREATE TABLE "RunSlot" (
  "runId" TEXT PRIMARY KEY REFERENCES "TestRun"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "suiteRunId" TEXT,
  "heartbeatAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "RunSlot_suiteRunId_idx" ON "RunSlot" ("suiteRunId");
INSERT INTO "RunSlot" ("runId", "suiteRunId", "heartbeatAt")
SELECT p."runId", p."suiteRunId", p."heartbeatAt"
FROM "RunResourcePermit" p JOIN "TestRun" r ON r.id = p."runId"
WHERE p."finishedAt" IS NULL AND r.status = 'RUNNING';
DROP TABLE "RunResourcePermit";
ALTER TABLE "Test" DROP COLUMN "resourceGuard";
UPDATE "Suite" SET "executionConfig" = "executionConfig" #- '{optimization,resourceGroups}'
WHERE "executionConfig" #> '{optimization,resourceGroups}' IS NOT NULL;
COMMIT;
