ALTER TABLE "Test" ADD COLUMN "sortOrder" INTEGER;

CREATE INDEX "Test_projectId_sortOrder_createdAt_id_idx" ON "Test"("projectId", "sortOrder", "createdAt", "id");
