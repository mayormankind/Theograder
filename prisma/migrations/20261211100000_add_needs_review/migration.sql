-- Segmentation-warning persistence: per-question review flag + plain reason.
-- Additive only; existing rows default to needs_review = false.
ALTER TABLE "question_results" ADD COLUMN "needs_review" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "review_reason" TEXT;
