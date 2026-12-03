BEGIN;
ALTER TABLE "Test" DROP COLUMN "sourceCaseId";
CREATE INDEX "Test_projectId_moduleId_idx" ON "Test"("projectId", "moduleId");
DROP TABLE "SourceCase";
ALTER TABLE "CheckModule" DROP COLUMN "externalKey";
COMMIT;
