-- AlterTable
ALTER TABLE "Test" ADD COLUMN     "moduleId" TEXT,
ADD COLUMN     "sourceCaseId" TEXT;

-- CreateTable
CREATE TABLE "CheckModule" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "parentId" TEXT,
    "externalKey" TEXT,

    CONSTRAINT "CheckModule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SourceCase" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "moduleId" TEXT NOT NULL,

    CONSTRAINT "SourceCase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CheckModule_projectId_externalKey_key" ON "CheckModule"("projectId", "externalKey");

-- CreateIndex
CREATE UNIQUE INDEX "CheckModule_projectId_parentId_name_key" ON "CheckModule"("projectId", "parentId", "name");

-- CreateIndex
CREATE INDEX "SourceCase_moduleId_idx" ON "SourceCase"("moduleId");

-- CreateIndex
CREATE UNIQUE INDEX "SourceCase_projectId_number_key" ON "SourceCase"("projectId", "number");

-- CreateIndex
CREATE INDEX "Test_projectId_moduleId_sourceCaseId_idx" ON "Test"("projectId", "moduleId", "sourceCaseId");

-- AddForeignKey
ALTER TABLE "CheckModule" ADD CONSTRAINT "CheckModule_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckModule" ADD CONSTRAINT "CheckModule_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "CheckModule"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SourceCase" ADD CONSTRAINT "SourceCase_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SourceCase" ADD CONSTRAINT "SourceCase_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "CheckModule"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Test" ADD CONSTRAINT "Test_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "CheckModule"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Test" ADD CONSTRAINT "Test_sourceCaseId_fkey" FOREIGN KEY ("sourceCaseId") REFERENCES "SourceCase"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
CREATE UNIQUE INDEX "CheckModule_root_name" ON "CheckModule"("projectId","name") WHERE "parentId" IS NULL;
