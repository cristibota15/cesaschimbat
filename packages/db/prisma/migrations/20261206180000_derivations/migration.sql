-- Derivations: parser output (articles, issues, derived metadata) becomes its own
-- append-only record, so a better parser can rebuild it without touching source text.

ALTER TYPE "ImportJobKind" ADD VALUE 'REPROCESS';
ALTER TYPE "ReviewTaskKind" ADD VALUE 'DERIVATION_MISMATCH';

CREATE TABLE "Derivation" (
    "id" UUID NOT NULL,
    "legalActVersionId" UUID NOT NULL,
    "parserVersion" INTEGER NOT NULL,
    "checkedParserVersion" INTEGER NOT NULL,
    "outputHash" CHAR(64) NOT NULL,
    "origin" TEXT NOT NULL,
    "importJobId" UUID,
    "changes" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "supersededAt" TIMESTAMP(3),

    CONSTRAINT "Derivation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Derivation_checked_gte_parser" CHECK ("checkedParserVersion" >= "parserVersion")
);
CREATE INDEX "Derivation_legalActVersionId_createdAt_idx" ON "Derivation"("legalActVersionId", "createdAt");
CREATE INDEX "Derivation_checkedParserVersion_idx" ON "Derivation"("checkedParserVersion");
ALTER TABLE "Derivation" ADD CONSTRAINT "Derivation_legalActVersionId_fkey" FOREIGN KEY ("legalActVersionId") REFERENCES "LegalActVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Derivation" ADD CONSTRAINT "Derivation_importJobId_fkey" FOREIGN KEY ("importJobId") REFERENCES "ImportJob"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ImportJob" ADD COLUMN "derivationsCreated" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "LegalActVersion" ADD COLUMN "currentDerivationId" UUID;
ALTER TABLE "ValidationError" ADD COLUMN "derivationId" UUID;
ALTER TABLE "ArticleVersion" ADD COLUMN "derivationId" UUID;

-- Backfill: every existing version gets one derivation, marked parserVersion 1
-- (produced before derivations were tracked) with an all-zero output hash, so the
-- reprocess job treats it as outdated.
INSERT INTO "Derivation" ("id", "legalActVersionId", "parserVersion", "checkedParserVersion", "outputHash", "origin", "createdAt")
SELECT gen_random_uuid(), v."id", 1, 1, repeat('0', 64), 'migration', v."createdAt"
FROM "LegalActVersion" v;

UPDATE "LegalActVersion" v
SET "currentDerivationId" = d."id"
FROM "Derivation" d
WHERE d."legalActVersionId" = v."id";

-- ArticleVersion is append-only (trigger). This one-off backfill only links
-- existing rows to their derivation; no content column changes.
ALTER TABLE "ArticleVersion" DISABLE TRIGGER article_version_immutable;
UPDATE "ArticleVersion" av
SET "derivationId" = d."id"
FROM "Derivation" d
WHERE d."legalActVersionId" = av."legalActVersionId";
ALTER TABLE "ArticleVersion" ENABLE TRIGGER article_version_immutable;
ALTER TABLE "ArticleVersion" ALTER COLUMN "derivationId" SET NOT NULL;

UPDATE "ValidationError" e
SET "derivationId" = d."id"
FROM "Derivation" d
WHERE d."legalActVersionId" = e."legalActVersionId";

DROP INDEX "ArticleVersion_articleId_legalActVersionId_key";
DROP INDEX "ArticleVersion_legalActVersionId_position_idx";
CREATE INDEX "ArticleVersion_derivationId_position_idx" ON "ArticleVersion"("derivationId", "position");
CREATE INDEX "ArticleVersion_legalActVersionId_idx" ON "ArticleVersion"("legalActVersionId");
CREATE UNIQUE INDEX "ArticleVersion_articleId_derivationId_key" ON "ArticleVersion"("articleId", "derivationId");
CREATE UNIQUE INDEX "LegalActVersion_currentDerivationId_key" ON "LegalActVersion"("currentDerivationId");
CREATE INDEX "ValidationError_derivationId_idx" ON "ValidationError"("derivationId");

ALTER TABLE "LegalActVersion" ADD CONSTRAINT "LegalActVersion_currentDerivationId_fkey" FOREIGN KEY ("currentDerivationId") REFERENCES "Derivation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ArticleVersion" ADD CONSTRAINT "ArticleVersion_derivationId_fkey" FOREIGN KEY ("derivationId") REFERENCES "Derivation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ValidationError" ADD CONSTRAINT "ValidationError_derivationId_fkey" FOREIGN KEY ("derivationId") REFERENCES "Derivation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Derivation rows: no DELETE; output identity is immutable. Only the bookkeeping
-- columns may change: checkedParserVersion (never downwards) and supersededAt.
CREATE OR REPLACE FUNCTION derivation_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Derivation rows are append-only (delete of %)', OLD.id;
  END IF;
  IF NEW."legalActVersionId" IS DISTINCT FROM OLD."legalActVersionId"
     OR NEW."parserVersion" IS DISTINCT FROM OLD."parserVersion"
     OR NEW."outputHash" IS DISTINCT FROM OLD."outputHash"
     OR NEW."origin" IS DISTINCT FROM OLD."origin"
     OR NEW."changes" IS DISTINCT FROM OLD."changes"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'Derivation output is immutable (id %)', OLD.id;
  END IF;
  IF NEW."checkedParserVersion" < OLD."checkedParserVersion" THEN
    RAISE EXCEPTION 'Derivation checkedParserVersion cannot decrease (id %)', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER derivation_immutable
  BEFORE UPDATE OR DELETE ON "Derivation"
  FOR EACH ROW EXECUTE FUNCTION derivation_guard();

-- An article version must belong to the same text as its derivation.
CREATE OR REPLACE FUNCTION article_version_derivation_check() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Derivation" d
    WHERE d."id" = NEW."derivationId" AND d."legalActVersionId" = NEW."legalActVersionId"
  ) THEN
    RAISE EXCEPTION 'ArticleVersion % belongs to a different version than derivation %', NEW.id, NEW."derivationId";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER article_version_derivation_consistent
  BEFORE INSERT ON "ArticleVersion"
  FOR EACH ROW EXECUTE FUNCTION article_version_derivation_check();

-- A version's current derivation must be one of its own.
CREATE OR REPLACE FUNCTION legal_act_version_derivation_check() RETURNS trigger AS $$
BEGIN
  IF NEW."currentDerivationId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Derivation" d
    WHERE d."id" = NEW."currentDerivationId" AND d."legalActVersionId" = NEW."id"
  ) THEN
    RAISE EXCEPTION 'LegalActVersion % cannot use derivation % of another version', NEW.id, NEW."currentDerivationId";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER legal_act_version_derivation_consistent
  BEFORE INSERT OR UPDATE OF "currentDerivationId" ON "LegalActVersion"
  FOR EACH ROW EXECUTE FUNCTION legal_act_version_derivation_check();
