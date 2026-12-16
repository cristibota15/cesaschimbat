-- pgvector is used for article embeddings (Phase 5).
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateEnum
CREATE TYPE "ActType" AS ENUM ('CONSTITUTIE', 'COD', 'LEGE', 'LEGE_CONSTITUTIONALA', 'ORDONANTA_URGENTA', 'ORDONANTA', 'HOTARARE_GUVERN', 'HOTARARE', 'DECRET', 'DECRET_LEGE', 'ORDIN', 'DECIZIE', 'DECIZIE_CCR', 'REGULAMENT', 'NORMA', 'INSTRUCTIUNI', 'METODOLOGIE', 'RECTIFICARE', 'OTHER');

-- CreateEnum
CREATE TYPE "LegislativeStatus" AS ENUM ('UNKNOWN', 'IN_FORCE', 'NOT_YET_IN_FORCE', 'PARTIALLY_AMENDED', 'SUSPENDED', 'REPEALED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ValidationStatus" AS ENUM ('PENDING', 'VERIFIED', 'REQUIRES_REVIEW', 'CONFLICTING_SOURCES', 'POTENTIALLY_OUTDATED', 'FAILED_VALIDATION');

-- CreateEnum
CREATE TYPE "VersionKind" AS ENUM ('ORIGINAL', 'CONSOLIDATED', 'SOURCE_CURRENT_TEXT', 'REPUBLICATION', 'CORRECTION', 'MANUAL_CORRECTION');

-- CreateEnum
CREATE TYPE "RawDocumentKind" AS ENUM ('SEARCH_RESPONSE', 'ACT_RECORD', 'DOCUMENT_PAGE');

-- CreateEnum
CREATE TYPE "ParseStatus" AS ENUM ('PENDING', 'PARSED', 'FAILED');

-- CreateEnum
CREATE TYPE "AmendmentKind" AS ENUM ('AMENDMENT', 'SUPPLEMENT', 'REPEAL', 'PARTIAL_REPEAL', 'SUSPENSION', 'CORRECTION', 'REPUBLICATION', 'CONSTITUTIONAL_COURT_DECISION', 'APPROVAL', 'REJECTION');

-- CreateEnum
CREATE TYPE "RelationshipKind" AS ENUM ('REFERENCES', 'AMENDS', 'REPEALS', 'APPROVES', 'IMPLEMENTS', 'TRANSPOSES', 'REPUBLISHES', 'CORRECTS');

-- CreateEnum
CREATE TYPE "DetectionMethod" AS ENUM ('SOURCE_METADATA', 'TEXT_PARSER', 'MANUAL');

-- CreateEnum
CREATE TYPE "ImportJobKind" AS ENUM ('BULK', 'INCREMENTAL', 'TARGETED', 'RECONCILIATION', 'MANUAL');

-- CreateEnum
CREATE TYPE "ImportJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LogLevel" AS ENUM ('DEBUG', 'INFO', 'WARN', 'ERROR');

-- CreateEnum
CREATE TYPE "Severity" AS ENUM ('INFO', 'WARNING', 'ERROR');

-- CreateEnum
CREATE TYPE "SourceAvailability" AS ENUM ('UNKNOWN', 'AVAILABLE', 'DEGRADED', 'ACCESS_DENIED', 'UNAVAILABLE');

-- CreateEnum
CREATE TYPE "ReviewTaskKind" AS ENUM ('CONTENT_CHANGED', 'VALIDATION_FAILED', 'CONFLICTING_SOURCES', 'AMBIGUOUS_AMENDMENT', 'PARSE_FAILURE', 'METADATA_CHANGED');

-- CreateEnum
CREATE TYPE "ReviewTaskStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('USER', 'EDITOR', 'ADMIN');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELLED', 'EXPIRED');

-- CreateTable
CREATE TABLE "LegislativeSource" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "reuseTermsNote" TEXT,
    "reuseTermsConfirmedAt" TIMESTAMP(3),
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "availability" "SourceAvailability" NOT NULL DEFAULT 'UNKNOWN',
    "availabilityDetail" TEXT,
    "availabilityCheckedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LegislativeSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RawSourceDocument" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "kind" "RawDocumentKind" NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "parentId" UUID,
    "requestFingerprint" TEXT,
    "requestSummary" JSONB,
    "httpStatus" INTEGER,
    "contentType" TEXT,
    "body" TEXT NOT NULL,
    "contentHash" CHAR(64) NOT NULL,
    "byteLength" INTEGER NOT NULL,
    "parseStatus" "ParseStatus" NOT NULL DEFAULT 'PENDING',
    "parseError" TEXT,
    "fetchedAt" TIMESTAMP(3) NOT NULL,
    "importJobId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RawSourceDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficialPublication" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "part" TEXT,
    "number" TEXT NOT NULL,
    "publicationDate" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OfficialPublication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LegalAct" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "sourceIdentifier" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "actType" "ActType" NOT NULL,
    "rawActType" TEXT NOT NULL,
    "actNumber" TEXT,
    "actYear" INTEGER,
    "actDate" DATE,
    "title" TEXT NOT NULL,
    "issuingAuthority" TEXT,
    "slug" TEXT NOT NULL,
    "commonName" TEXT,
    "publicationId" UUID,
    "publicationDate" DATE,
    "entryIntoForceDate" DATE,
    "entryIntoForceDateSource" TEXT,
    "repealDate" DATE,
    "status" "LegislativeStatus" NOT NULL DEFAULT 'UNKNOWN',
    "validationStatus" "ValidationStatus" NOT NULL DEFAULT 'PENDING',
    "isIndexable" BOOLEAN NOT NULL DEFAULT false,
    "currentVersionId" UUID,
    "firstDiscoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastFetchedAt" TIMESTAMP(3),
    "lastVerifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LegalAct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LegalActVersion" (
    "id" UUID NOT NULL,
    "legalActId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "kind" "VersionKind" NOT NULL,
    "originalContent" TEXT NOT NULL,
    "normalizedContent" TEXT NOT NULL,
    "contentHash" CHAR(64) NOT NULL,
    "originalContentHash" CHAR(64) NOT NULL,
    "title" TEXT NOT NULL,
    "validFrom" DATE,
    "validTo" DATE,
    "consolidatedAsOf" DATE,
    "sourceEffectiveDate" TEXT,
    "publicationId" UUID,
    "validationStatus" "ValidationStatus" NOT NULL DEFAULT 'PENDING',
    "rawSourceDocumentId" UUID,
    "supersededAt" TIMESTAMP(3),
    "fetchedAt" TIMESTAMP(3) NOT NULL,
    "createdByUserId" UUID,
    "correctionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LegalActVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Article" (
    "id" UUID NOT NULL,
    "legalActId" UUID NOT NULL,
    "articleKey" TEXT NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Article_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ArticleVersion" (
    "id" UUID NOT NULL,
    "articleId" UUID NOT NULL,
    "legalActVersionId" UUID NOT NULL,
    "heading" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "contentHash" CHAR(64) NOT NULL,
    "paragraphs" JSONB NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ArticleVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LegislativeAmendment" (
    "id" UUID NOT NULL,
    "amendedActId" UUID NOT NULL,
    "amendingActId" UUID,
    "amendingActReference" TEXT,
    "resultingVersionId" UUID,
    "kind" "AmendmentKind" NOT NULL,
    "affectedProvision" TEXT,
    "effectiveDate" DATE,
    "detectedBy" "DetectionMethod" NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LegislativeAmendment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LegislativeRelationship" (
    "id" UUID NOT NULL,
    "fromActId" UUID NOT NULL,
    "toActId" UUID,
    "referenceText" TEXT NOT NULL,
    "kind" "RelationshipKind" NOT NULL,
    "detectedBy" "DetectionMethod" NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LegislativeRelationship_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportJob" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "kind" "ImportJobKind" NOT NULL,
    "status" "ImportJobStatus" NOT NULL DEFAULT 'QUEUED',
    "params" JSONB NOT NULL,
    "triggeredBy" TEXT NOT NULL,
    "queueJobId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "pagesFetched" INTEGER NOT NULL DEFAULT 0,
    "recordsSeen" INTEGER NOT NULL DEFAULT 0,
    "actsCreated" INTEGER NOT NULL DEFAULT 0,
    "versionsCreated" INTEGER NOT NULL DEFAULT 0,
    "unchanged" INTEGER NOT NULL DEFAULT 0,
    "recordsFailed" INTEGER NOT NULL DEFAULT 0,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImportJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncCheckpoint" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "cursor" JSONB NOT NULL,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncCheckpoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncLog" (
    "id" UUID NOT NULL,
    "importJobId" UUID,
    "level" "LogLevel" NOT NULL,
    "event" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ValidationError" (
    "id" UUID NOT NULL,
    "legalActId" UUID,
    "legalActVersionId" UUID,
    "rawSourceDocumentId" UUID,
    "ruleCode" TEXT NOT NULL,
    "severity" "Severity" NOT NULL,
    "message" TEXT NOT NULL,
    "details" JSONB,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ValidationError_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewTask" (
    "id" UUID NOT NULL,
    "kind" "ReviewTaskKind" NOT NULL,
    "status" "ReviewTaskStatus" NOT NULL DEFAULT 'OPEN',
    "legalActId" UUID,
    "payload" JSONB NOT NULL,
    "assignedToId" UUID,
    "resolvedById" UUID,
    "resolution" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReviewTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "emailVerified" TIMESTAMP(3),
    "name" TEXT,
    "role" "UserRole" NOT NULL DEFAULT 'USER',
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserSubscription" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "planCode" TEXT NOT NULL,
    "status" "SubscriptionStatus" NOT NULL,
    "stripeCustomerId" TEXT,
    "stripeSubscriptionId" TEXT,
    "currentPeriodEnd" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserBookmark" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "legalActId" UUID NOT NULL,
    "articleKey" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserBookmark_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserLegislativeAlert" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "legalActId" UUID NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserLegislativeAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "readAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "actorUserId" UUID,
    "actorLabel" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT,
    "targetId" TEXT,
    "details" JSONB,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AIConversation" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "title" TEXT,
    "messages" JSONB NOT NULL,
    "promptTokens" INTEGER NOT NULL DEFAULT 0,
    "completionTokens" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AIConversation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LegislativeSource_code_key" ON "LegislativeSource"("code");

-- CreateIndex
CREATE INDEX "RawSourceDocument_sourceId_kind_fetchedAt_idx" ON "RawSourceDocument"("sourceId", "kind", "fetchedAt");

-- CreateIndex
CREATE INDEX "RawSourceDocument_parseStatus_idx" ON "RawSourceDocument"("parseStatus");

-- CreateIndex
CREATE UNIQUE INDEX "RawSourceDocument_sourceId_sourceKey_contentHash_key" ON "RawSourceDocument"("sourceId", "sourceKey", "contentHash");

-- CreateIndex
CREATE INDEX "OfficialPublication_publicationDate_idx" ON "OfficialPublication"("publicationDate");

-- CreateIndex
CREATE UNIQUE INDEX "OfficialPublication_name_number_publicationDate_key" ON "OfficialPublication"("name", "number", "publicationDate");

-- CreateIndex
CREATE UNIQUE INDEX "LegalAct_slug_key" ON "LegalAct"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "LegalAct_currentVersionId_key" ON "LegalAct"("currentVersionId");

-- CreateIndex
CREATE INDEX "LegalAct_actType_actNumber_actYear_idx" ON "LegalAct"("actType", "actNumber", "actYear");

-- CreateIndex
CREATE INDEX "LegalAct_status_validationStatus_idx" ON "LegalAct"("status", "validationStatus");

-- CreateIndex
CREATE INDEX "LegalAct_publicationDate_idx" ON "LegalAct"("publicationDate");

-- CreateIndex
CREATE INDEX "LegalAct_updatedAt_idx" ON "LegalAct"("updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "LegalAct_sourceId_sourceIdentifier_key" ON "LegalAct"("sourceId", "sourceIdentifier");

-- CreateIndex
CREATE INDEX "LegalActVersion_legalActId_validFrom_idx" ON "LegalActVersion"("legalActId", "validFrom");

-- CreateIndex
CREATE UNIQUE INDEX "LegalActVersion_legalActId_sequence_key" ON "LegalActVersion"("legalActId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "LegalActVersion_legalActId_contentHash_kind_key" ON "LegalActVersion"("legalActId", "contentHash", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "Article_legalActId_articleKey_key" ON "Article"("legalActId", "articleKey");

-- CreateIndex
CREATE INDEX "ArticleVersion_legalActVersionId_position_idx" ON "ArticleVersion"("legalActVersionId", "position");

-- CreateIndex
CREATE INDEX "ArticleVersion_contentHash_idx" ON "ArticleVersion"("contentHash");

-- CreateIndex
CREATE UNIQUE INDEX "ArticleVersion_articleId_legalActVersionId_key" ON "ArticleVersion"("articleId", "legalActVersionId");

-- CreateIndex
CREATE INDEX "LegislativeAmendment_amendedActId_effectiveDate_idx" ON "LegislativeAmendment"("amendedActId", "effectiveDate");

-- CreateIndex
CREATE INDEX "LegislativeAmendment_amendingActId_idx" ON "LegislativeAmendment"("amendingActId");

-- CreateIndex
CREATE INDEX "LegislativeRelationship_toActId_idx" ON "LegislativeRelationship"("toActId");

-- CreateIndex
CREATE UNIQUE INDEX "LegislativeRelationship_fromActId_kind_referenceText_key" ON "LegislativeRelationship"("fromActId", "kind", "referenceText");

-- CreateIndex
CREATE INDEX "ImportJob_status_createdAt_idx" ON "ImportJob"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ImportJob_sourceId_createdAt_idx" ON "ImportJob"("sourceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SyncCheckpoint_sourceId_key_key" ON "SyncCheckpoint"("sourceId", "key");

-- CreateIndex
CREATE INDEX "SyncLog_importJobId_createdAt_idx" ON "SyncLog"("importJobId", "createdAt");

-- CreateIndex
CREATE INDEX "SyncLog_level_createdAt_idx" ON "SyncLog"("level", "createdAt");

-- CreateIndex
CREATE INDEX "ValidationError_ruleCode_severity_idx" ON "ValidationError"("ruleCode", "severity");

-- CreateIndex
CREATE INDEX "ValidationError_legalActId_idx" ON "ValidationError"("legalActId");

-- CreateIndex
CREATE INDEX "ValidationError_resolvedAt_idx" ON "ValidationError"("resolvedAt");

-- CreateIndex
CREATE INDEX "ReviewTask_status_kind_createdAt_idx" ON "ReviewTask"("status", "kind", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "UserSubscription_stripeSubscriptionId_key" ON "UserSubscription"("stripeSubscriptionId");

-- CreateIndex
CREATE INDEX "UserSubscription_userId_status_idx" ON "UserSubscription"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "UserBookmark_userId_legalActId_articleKey_key" ON "UserBookmark"("userId", "legalActId", "articleKey");

-- CreateIndex
CREATE UNIQUE INDEX "UserLegislativeAlert_userId_legalActId_key" ON "UserLegislativeAlert"("userId", "legalActId");

-- CreateIndex
CREATE INDEX "Notification_userId_readAt_idx" ON "Notification"("userId", "readAt");

-- CreateIndex
CREATE INDEX "AuditLog_action_createdAt_idx" ON "AuditLog"("action", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_targetType_targetId_idx" ON "AuditLog"("targetType", "targetId");

-- CreateIndex
CREATE INDEX "AIConversation_userId_updatedAt_idx" ON "AIConversation"("userId", "updatedAt");

-- AddForeignKey
ALTER TABLE "RawSourceDocument" ADD CONSTRAINT "RawSourceDocument_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "LegislativeSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RawSourceDocument" ADD CONSTRAINT "RawSourceDocument_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "RawSourceDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RawSourceDocument" ADD CONSTRAINT "RawSourceDocument_importJobId_fkey" FOREIGN KEY ("importJobId") REFERENCES "ImportJob"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalAct" ADD CONSTRAINT "LegalAct_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "LegislativeSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalAct" ADD CONSTRAINT "LegalAct_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "OfficialPublication"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalAct" ADD CONSTRAINT "LegalAct_currentVersionId_fkey" FOREIGN KEY ("currentVersionId") REFERENCES "LegalActVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalActVersion" ADD CONSTRAINT "LegalActVersion_legalActId_fkey" FOREIGN KEY ("legalActId") REFERENCES "LegalAct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalActVersion" ADD CONSTRAINT "LegalActVersion_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "OfficialPublication"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalActVersion" ADD CONSTRAINT "LegalActVersion_rawSourceDocumentId_fkey" FOREIGN KEY ("rawSourceDocumentId") REFERENCES "RawSourceDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalActVersion" ADD CONSTRAINT "LegalActVersion_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Article" ADD CONSTRAINT "Article_legalActId_fkey" FOREIGN KEY ("legalActId") REFERENCES "LegalAct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ArticleVersion" ADD CONSTRAINT "ArticleVersion_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ArticleVersion" ADD CONSTRAINT "ArticleVersion_legalActVersionId_fkey" FOREIGN KEY ("legalActVersionId") REFERENCES "LegalActVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegislativeAmendment" ADD CONSTRAINT "LegislativeAmendment_amendedActId_fkey" FOREIGN KEY ("amendedActId") REFERENCES "LegalAct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegislativeAmendment" ADD CONSTRAINT "LegislativeAmendment_amendingActId_fkey" FOREIGN KEY ("amendingActId") REFERENCES "LegalAct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegislativeAmendment" ADD CONSTRAINT "LegislativeAmendment_resultingVersionId_fkey" FOREIGN KEY ("resultingVersionId") REFERENCES "LegalActVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegislativeRelationship" ADD CONSTRAINT "LegislativeRelationship_fromActId_fkey" FOREIGN KEY ("fromActId") REFERENCES "LegalAct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegislativeRelationship" ADD CONSTRAINT "LegislativeRelationship_toActId_fkey" FOREIGN KEY ("toActId") REFERENCES "LegalAct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportJob" ADD CONSTRAINT "ImportJob_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "LegislativeSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncCheckpoint" ADD CONSTRAINT "SyncCheckpoint_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "LegislativeSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncLog" ADD CONSTRAINT "SyncLog_importJobId_fkey" FOREIGN KEY ("importJobId") REFERENCES "ImportJob"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ValidationError" ADD CONSTRAINT "ValidationError_legalActId_fkey" FOREIGN KEY ("legalActId") REFERENCES "LegalAct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ValidationError" ADD CONSTRAINT "ValidationError_legalActVersionId_fkey" FOREIGN KEY ("legalActVersionId") REFERENCES "LegalActVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ValidationError" ADD CONSTRAINT "ValidationError_rawSourceDocumentId_fkey" FOREIGN KEY ("rawSourceDocumentId") REFERENCES "RawSourceDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewTask" ADD CONSTRAINT "ReviewTask_legalActId_fkey" FOREIGN KEY ("legalActId") REFERENCES "LegalAct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewTask" ADD CONSTRAINT "ReviewTask_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewTask" ADD CONSTRAINT "ReviewTask_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserSubscription" ADD CONSTRAINT "UserSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserBookmark" ADD CONSTRAINT "UserBookmark_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserBookmark" ADD CONSTRAINT "UserBookmark_legalActId_fkey" FOREIGN KEY ("legalActId") REFERENCES "LegalAct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserLegislativeAlert" ADD CONSTRAINT "UserLegislativeAlert_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserLegislativeAlert" ADD CONSTRAINT "UserLegislativeAlert_legalActId_fkey" FOREIGN KEY ("legalActId") REFERENCES "LegalAct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AIConversation" ADD CONSTRAINT "AIConversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Append-only guarantees (DATA_INTEGRITY.md, rules R1 and R2).
-- Raw payloads may never be modified or deleted. Only parse bookkeeping may change.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION raw_source_document_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'RawSourceDocument rows are append-only (delete of %)', OLD.id;
  END IF;
  IF NEW.body IS DISTINCT FROM OLD.body
     OR NEW."contentHash" IS DISTINCT FROM OLD."contentHash"
     OR NEW."sourceKey" IS DISTINCT FROM OLD."sourceKey"
     OR NEW."sourceId" IS DISTINCT FROM OLD."sourceId"
     OR NEW."fetchedAt" IS DISTINCT FROM OLD."fetchedAt" THEN
    RAISE EXCEPTION 'RawSourceDocument payload is immutable (id %)', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER raw_source_document_immutable
  BEFORE UPDATE OR DELETE ON "RawSourceDocument"
  FOR EACH ROW EXECUTE FUNCTION raw_source_document_guard();

-- Version text and identity are immutable. Status/supersededAt bookkeeping may change.
CREATE OR REPLACE FUNCTION legal_act_version_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'LegalActVersion rows are append-only (delete of %)', OLD.id;
  END IF;
  IF NEW."originalContent" IS DISTINCT FROM OLD."originalContent"
     OR NEW."normalizedContent" IS DISTINCT FROM OLD."normalizedContent"
     OR NEW."contentHash" IS DISTINCT FROM OLD."contentHash"
     OR NEW."originalContentHash" IS DISTINCT FROM OLD."originalContentHash"
     OR NEW."legalActId" IS DISTINCT FROM OLD."legalActId"
     OR NEW.sequence IS DISTINCT FROM OLD.sequence
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW."rawSourceDocumentId" IS DISTINCT FROM OLD."rawSourceDocumentId"
     OR NEW."fetchedAt" IS DISTINCT FROM OLD."fetchedAt" THEN
    RAISE EXCEPTION 'LegalActVersion content is immutable (id %)', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER legal_act_version_immutable
  BEFORE UPDATE OR DELETE ON "LegalActVersion"
  FOR EACH ROW EXECUTE FUNCTION legal_act_version_guard();

CREATE OR REPLACE FUNCTION article_version_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ArticleVersion rows are append-only (% of %)', TG_OP, OLD.id;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER article_version_immutable
  BEFORE UPDATE OR DELETE ON "ArticleVersion"
  FOR EACH ROW EXECUTE FUNCTION article_version_guard();
