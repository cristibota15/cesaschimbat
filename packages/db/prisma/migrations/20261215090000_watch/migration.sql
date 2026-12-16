-- CreateEnum
CREATE TYPE "WatchMatchKind" AS ENUM ('AMENDS', 'REPEALS', 'IMPLEMENTS', 'INTERPRETS', 'CORRECTS', 'REPUBLISHES', 'MENTIONS');

-- CreateTable
CREATE TABLE "WatchMatch" (
    "id" UUID NOT NULL,
    "watchKey" TEXT NOT NULL,
    "legalActId" UUID NOT NULL,
    "kind" "WatchMatchKind" NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "foundIn" TEXT NOT NULL,
    "evidence" TEXT NOT NULL,
    "detectedBy" "DetectionMethod" NOT NULL,
    "ruleVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WatchMatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonitorulOficialNotice" (
    "id" UUID NOT NULL,
    "issueNumber" TEXT NOT NULL,
    "issueDate" DATE NOT NULL,
    "part" TEXT NOT NULL,
    "issuer" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "actNumber" TEXT,
    "actDate" DATE,
    "issueUrl" TEXT NOT NULL,
    "identityHash" CHAR(64) NOT NULL,
    "watchKeys" TEXT[],
    "watchKind" "WatchMatchKind",
    "rawSourceDocumentId" UUID NOT NULL,
    "legalActId" UUID,
    "linkedAt" TIMESTAMP(3),
    "firstSeenAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonitorulOficialNotice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WatchMatch_watchKey_kind_createdAt_idx" ON "WatchMatch"("watchKey", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "WatchMatch_legalActId_idx" ON "WatchMatch"("legalActId");

-- CreateIndex
CREATE UNIQUE INDEX "WatchMatch_watchKey_legalActId_key" ON "WatchMatch"("watchKey", "legalActId");

-- CreateIndex
CREATE UNIQUE INDEX "MonitorulOficialNotice_identityHash_key" ON "MonitorulOficialNotice"("identityHash");

-- CreateIndex
CREATE INDEX "MonitorulOficialNotice_issueDate_idx" ON "MonitorulOficialNotice"("issueDate");

-- CreateIndex
CREATE INDEX "MonitorulOficialNotice_legalActId_idx" ON "MonitorulOficialNotice"("legalActId");

-- AddForeignKey
ALTER TABLE "WatchMatch" ADD CONSTRAINT "WatchMatch_legalActId_fkey" FOREIGN KEY ("legalActId") REFERENCES "LegalAct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitorulOficialNotice" ADD CONSTRAINT "MonitorulOficialNotice_legalActId_fkey" FOREIGN KEY ("legalActId") REFERENCES "LegalAct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitorulOficialNotice" ADD CONSTRAINT "MonitorulOficialNotice_rawSourceDocumentId_fkey" FOREIGN KEY ("rawSourceDocumentId") REFERENCES "RawSourceDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

