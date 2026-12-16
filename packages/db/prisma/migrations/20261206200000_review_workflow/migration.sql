-- AlterTable
ALTER TABLE "LegalActVersion" ADD COLUMN     "basedOnVersionId" UUID,
ADD COLUMN     "correctionEdits" JSONB,
ADD COLUMN     "createdByLabel" TEXT;

-- AlterTable
ALTER TABLE "ReviewTask" ADD COLUMN     "resolvedByLabel" TEXT;

-- AddForeignKey
ALTER TABLE "LegalActVersion" ADD CONSTRAINT "LegalActVersion_basedOnVersionId_fkey" FOREIGN KEY ("basedOnVersionId") REFERENCES "LegalActVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Who made a version and why is part of its identity, like its text.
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
     OR NEW."fetchedAt" IS DISTINCT FROM OLD."fetchedAt"
     OR NEW."createdByUserId" IS DISTINCT FROM OLD."createdByUserId"
     OR NEW."createdByLabel" IS DISTINCT FROM OLD."createdByLabel"
     OR NEW."correctionReason" IS DISTINCT FROM OLD."correctionReason"
     OR NEW."basedOnVersionId" IS DISTINCT FROM OLD."basedOnVersionId"
     OR NEW."correctionEdits" IS DISTINCT FROM OLD."correctionEdits" THEN
    RAISE EXCEPTION 'LegalActVersion content is immutable (id %)', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- R3: a manual correction always says what it corrects, why, and how.
CREATE OR REPLACE FUNCTION manual_correction_check() RETURNS trigger AS $$
BEGIN
  IF NEW.kind = 'MANUAL_CORRECTION' THEN
    IF NEW."basedOnVersionId" IS NULL OR NEW."correctionReason" IS NULL OR NEW."correctionEdits" IS NULL
       OR (NEW."createdByUserId" IS NULL AND NEW."createdByLabel" IS NULL) THEN
      RAISE EXCEPTION 'MANUAL_CORRECTION % needs basedOnVersionId, correctionReason, correctionEdits and an author', NEW.id;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "LegalActVersion" b WHERE b.id = NEW."basedOnVersionId" AND b."legalActId" = NEW."legalActId") THEN
      RAISE EXCEPTION 'MANUAL_CORRECTION % must be based on a version of the same act', NEW.id;
    END IF;
  ELSIF NEW."basedOnVersionId" IS NOT NULL OR NEW."correctionEdits" IS NOT NULL THEN
    RAISE EXCEPTION 'Only MANUAL_CORRECTION versions carry correction data (id %)', NEW.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER manual_correction_consistent
  BEFORE INSERT ON "LegalActVersion"
  FOR EACH ROW EXECUTE FUNCTION manual_correction_check();
