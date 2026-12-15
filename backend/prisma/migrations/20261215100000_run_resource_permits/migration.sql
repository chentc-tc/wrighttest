ALTER TABLE "Test" ADD COLUMN "resourceGuard" JSONB;
ALTER TABLE "TestRun" ADD COLUMN "executionSnapshot" JSONB, ADD COLUMN "executionMetrics" JSONB;

CREATE TABLE "RunResourcePermit" (
  "runId" TEXT PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "environmentId" TEXT,
  "suiteRunId" TEXT,
  "resourceId" TEXT,
  "exclusive" BOOLEAN NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "heartbeatAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" TIMESTAMP(3),
  "blockedReason" TEXT,
  "recoveredAt" TIMESTAMP(3)
);
CREATE INDEX "RunResourcePermit_projectId_finishedAt_idx" ON "RunResourcePermit"("projectId", "finishedAt");
CREATE INDEX "RunResourcePermit_suiteRunId_finishedAt_idx" ON "RunResourcePermit"("suiteRunId", "finishedAt");
