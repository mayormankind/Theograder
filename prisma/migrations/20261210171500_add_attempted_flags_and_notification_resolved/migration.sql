-- AlterTable
ALTER TABLE "question_results" ADD COLUMN     "attempted" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "answerFound" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "resolved" BOOLEAN NOT NULL DEFAULT false;
