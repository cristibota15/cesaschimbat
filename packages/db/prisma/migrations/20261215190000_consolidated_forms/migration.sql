-- Consolidated forms read from legislatie.just.ro DetaliiDocument pages (unofficial).
-- CreateTable
CREATE TABLE "ConsolidatedText" (
    "id" UUID NOT NULL,
    "watchKey" TEXT NOT NULL,
    "legalActId" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "pageId" TEXT NOT NULL,
    "documentId" TEXT,
    "asOf" DATE NOT NULL,
    "title" TEXT NOT NULL,
    "subtitle" TEXT NOT NULL,
    "history" JSONB NOT NULL,
    "preamble" JSONB NOT NULL,
    "contentHash" CHAR(64) NOT NULL,
    "articleCount" INTEGER NOT NULL,
    "changeCount" INTEGER NOT NULL DEFAULT 0,
    "pendingOldTexts" INTEGER NOT NULL DEFAULT 0,
    "isCurrent" BOOLEAN NOT NULL DEFAULT false,
    "rawSourceDocumentId" UUID NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL,
    "lastCheckedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsolidatedText_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConsolidatedArticle" (
    "id" UUID NOT NULL,
    "consolidatedTextId" UUID NOT NULL,
    "articleKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "divisions" JSONB NOT NULL,
    "body" JSONB NOT NULL,
    "text" TEXT NOT NULL,
    "searchText" TEXT NOT NULL,
    "lastChangedAt" DATE,

    CONSTRAINT "ConsolidatedArticle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConsolidatedChange" (
    "id" UUID NOT NULL,
    "consolidatedTextId" UUID NOT NULL,
    "articleKey" TEXT NOT NULL,
    "provisionKey" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "op" TEXT NOT NULL,
    "effectiveDate" DATE NOT NULL,
    "note" TEXT NOT NULL,
    "byActHeading" TEXT,
    "byActType" "ActType",
    "byActNumber" TEXT,
    "byActDate" DATE,
    "byActId" UUID,
    "publicationNumber" TEXT,
    "publicationDate" DATE,
    "newText" TEXT NOT NULL,
    "oldText" TEXT,
    "oldStatus" TEXT NOT NULL,
    "oldAsOf" DATE,
    "oldDocumentId" TEXT,

    CONSTRAINT "ConsolidatedChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ConsolidatedText_watchKey_isCurrent_idx" ON "ConsolidatedText"("watchKey", "isCurrent");

-- CreateIndex
CREATE UNIQUE INDEX "ConsolidatedText_watchKey_contentHash_key" ON "ConsolidatedText"("watchKey", "contentHash");

-- CreateIndex
CREATE INDEX "ConsolidatedArticle_consolidatedTextId_position_idx" ON "ConsolidatedArticle"("consolidatedTextId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "ConsolidatedArticle_consolidatedTextId_articleKey_key" ON "ConsolidatedArticle"("consolidatedTextId", "articleKey");

-- CreateIndex
CREATE INDEX "ConsolidatedChange_consolidatedTextId_effectiveDate_idx" ON "ConsolidatedChange"("consolidatedTextId", "effectiveDate");

-- CreateIndex
CREATE INDEX "ConsolidatedChange_byActId_idx" ON "ConsolidatedChange"("byActId");

-- CreateIndex
CREATE UNIQUE INDEX "ConsolidatedChange_consolidatedTextId_articleKey_provisionK_key" ON "ConsolidatedChange"("consolidatedTextId", "articleKey", "provisionKey");

-- AddForeignKey
ALTER TABLE "ConsolidatedText" ADD CONSTRAINT "ConsolidatedText_legalActId_fkey" FOREIGN KEY ("legalActId") REFERENCES "LegalAct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsolidatedText" ADD CONSTRAINT "ConsolidatedText_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "LegislativeSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsolidatedText" ADD CONSTRAINT "ConsolidatedText_rawSourceDocumentId_fkey" FOREIGN KEY ("rawSourceDocumentId") REFERENCES "RawSourceDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsolidatedArticle" ADD CONSTRAINT "ConsolidatedArticle_consolidatedTextId_fkey" FOREIGN KEY ("consolidatedTextId") REFERENCES "ConsolidatedText"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsolidatedChange" ADD CONSTRAINT "ConsolidatedChange_consolidatedTextId_fkey" FOREIGN KEY ("consolidatedTextId") REFERENCES "ConsolidatedText"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsolidatedChange" ADD CONSTRAINT "ConsolidatedChange_byActId_fkey" FOREIGN KEY ("byActId") REFERENCES "LegalAct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

