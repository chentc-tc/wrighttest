CREATE TABLE "RunArtifact" (
    "filename" TEXT PRIMARY KEY,
    "runId" TEXT REFERENCES "TestRun"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "validationProjectId" TEXT REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "size" BIGINT NOT NULL CHECK ("size" > 0),
    "sha256" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ("runId" IS NULL OR "validationProjectId" IS NULL)
);
CREATE INDEX "RunArtifact_runId_idx" ON "RunArtifact"("runId");
CREATE INDEX "RunArtifact_validationProjectId_idx" ON "RunArtifact"("validationProjectId");

CREATE TABLE "RunArtifactChunk" (
    "filename" TEXT NOT NULL REFERENCES "RunArtifact"("filename") ON DELETE CASCADE ON UPDATE CASCADE,
    "position" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    PRIMARY KEY ("filename", "position")
);
