-- AlterTable
ALTER TABLE "LegalAct" ADD COLUMN     "searchIndexedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "LegalAct_searchIndexedAt_idx" ON "LegalAct"("searchIndexedAt");

