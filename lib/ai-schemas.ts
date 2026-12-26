import { z } from "zod";

/**
 * Strict schemas for AI-service responses. Unknown keys are stripped,
 * wrong types fail closed: a malformed or hostile upstream body must
 * never be persisted as grades, identity or rubric content.
 */

const boundedString = (max: number) => z.string().max(max);

export const ocrWarningSchema = z.object({
  code: boundedString(64).min(1),
  page: z.number().int().min(1).max(10000).nullable().optional(),
  reason: boundedString(1000).min(1),
});
export type OcrWarning = z.infer<typeof ocrWarningSchema>;

export const ocrResponseSchema = z.object({
  extracted_text: boundedString(500_000),
  extraction_method: boundedString(64).optional(),
  confidence_flag: boundedString(64).optional(),
  // Round 6 / AI 278322a: truncation, failed-page and low-quality
  // warnings must survive to /grade and to the persisted flags.
  warnings: z.array(ocrWarningSchema).max(100).optional(),
  needs_review: z.boolean().optional(),
  truncated: z.boolean().optional(),
});
export type OcrResponse = z.infer<typeof ocrResponseSchema>;

const segmentMapSchema = z
  .record(z.string().max(64), boundedString(200_000))
  .refine((value) => Object.keys(value).length <= 200, {
    message: "Too many segments",
  });

export const segmentationWarningSchema = z.object({
  code: boundedString(64).optional(),
  // AI 19f54ec: excess unnumbered headings carry question=null
  // (whole-script review) plus a 1-based occurrence in document
  // order, so every excess heading keeps its own warning.
  question: boundedString(64).nullable().optional(),
  question_id: boundedString(64).nullable().optional(),
  questionId: boundedString(64).nullable().optional(),
  label: boundedString(64).nullable().optional(),
  reason: boundedString(1000).optional(),
  message: boundedString(1000).optional(),
  warning: boundedString(1000).optional(),
  suspected_merged_into: boundedString(64).nullable().optional(),
  suspectedMergedInto: boundedString(64).nullable().optional(),
  occurrence: z.number().int().min(1).max(10000).nullable().optional(),
});
export type SegmentationWarning = z.infer<typeof segmentationWarningSchema>;

// /segment contract (AI 19f54ec): include_warnings:true returns
// {segments, segmentation_warnings, needs_review}; the bare
// {label: answer} dict remains accepted for older services, but
// round 8 treats it as fail-safe needs-review (below): a bare dict
// carries no warning channel, so excess/merged headings would be
// silently invisible if it were trusted as clean.
export const segmentResponseSchema = z.union([
  z.object({
    segments: segmentMapSchema,
    segmentation_warnings: z.array(segmentationWarningSchema).max(200).optional(),
    needs_review: z.boolean().optional(),
  }),
  segmentMapSchema,
]);
export type SegmentResponse = z.infer<typeof segmentResponseSchema>;

/** Normalise either /segment shape; warnings are never dropped. */
export function normalizeSegmentResponse(value: SegmentResponse): {
  segments: Record<string, string>;
  segmentationWarnings: SegmentationWarning[];
  needsReview: boolean;
} {
  if ("segments" in value && typeof value.segments === "object") {
    const shaped = value as {
      segments: Record<string, string>;
      segmentation_warnings?: SegmentationWarning[];
      needs_review?: boolean;
    };
    const warnings = shaped.segmentation_warnings ?? [];
    return {
      segments: shaped.segments,
      segmentationWarnings: warnings,
      needsReview: shaped.needs_review === true || warnings.length > 0,
    };
  }
  return {
    segments: value as Record<string, string>,
    segmentationWarnings: [
      {
        code: "segmentation_warnings_unavailable",
        question: null,
        reason:
          "Segmentation warnings were unavailable for this script; check each answer against the original script.",
      },
    ],
    needsReview: true,
  };
}

const conceptList = z.array(boundedString(2000)).max(100).optional();

export const gradeQuestionSchema = z.object({
  question: boundedString(64).min(1),
  score: z.number().finite(),
  maxScore: z.number().finite().optional(),
  confidence: z.number().finite().min(0).max(1).optional(),
  feedback: boundedString(5000).optional(),
  answer: boundedString(200_000).optional(),
  attempted: z.boolean().optional(),
  answer_found: z.boolean().optional(),
  needs_review: z.boolean().optional(),
  needsReview: z.boolean().optional(),
  review_reason: boundedString(1000).nullable().optional(),
  reviewReason: boundedString(1000).nullable().optional(),
  segmentation_warning: z
    .union([boundedString(1000), z.array(boundedString(1000)).max(20)])
    .optional(),
  segmentation_warnings: z
    .union([boundedString(1000), z.array(boundedString(1000)).max(20)])
    .optional(),
  suspected_merged_answer: z.boolean().optional(),
  suspectedMergedAnswer: z.boolean().optional(),
  breakdown: z.array(z.number().finite()).max(200).optional(),
  matched_concepts: conceptList,
  partial_concepts: conceptList,
  missing_concepts: conceptList,
});
export type GradeQuestion = z.infer<typeof gradeQuestionSchema>;

export const gradeResponseSchema = z.object({
  questions: z.array(gradeQuestionSchema).max(200),
  segmentation_warnings: z
    .array(z.union([boundedString(1000), segmentationWarningSchema]))
    .max(200)
    .optional(),
  ocr_warnings: z.array(ocrWarningSchema).max(100).optional(),
  needs_review: z.boolean().optional(),
});
export type GradeResponse = z.infer<typeof gradeResponseSchema>;

export const identityResponseSchema = z.object({
  matric: boundedString(64).nullable().optional(),
  confidence: z.number().finite().min(0).max(1).optional(),
  needs_review: z.boolean().optional(),
  truncated: z.boolean().optional(),
});
export type IdentityResponse = z.infer<typeof identityResponseSchema>;

export const extractedRubricSchema = z.object({
  title: boundedString(200),
  description: boundedString(2000).optional(),
  courseCode: boundedString(32).optional(),
  examType: boundedString(64).optional(),
  totalMarks: z.number().finite().positive().max(10000),
  questions: z
    .array(
      z.object({
        questionNumber: boundedString(32).min(1),
        questionText: boundedString(5000).min(1),
        maxScore: z.number().finite().positive().max(1000),
        parts: z
          .array(
            z.object({
              label: boundedString(32),
              expectedAnswer: boundedString(5000),
              keyPoints: z.array(boundedString(2000)).max(50),
              marks: z.number().finite().min(0).max(1000),
            }),
          )
          .max(50),
      }),
    )
    .min(1)
    .max(100),
});
export type ExtractedRubric = z.infer<typeof extractedRubricSchema>;

export const rubricExtractResponseSchema = z
  .object({
    success: z.boolean(),
    rubric: extractedRubricSchema.optional(),
    confidence: z.number().finite().min(0).max(1).optional(),
    error: boundedString(500).optional(),
  })
  .refine((value) => !value.success || Boolean(value.rubric), {
    message: "Successful extraction must carry a rubric",
  });
export type RubricExtractResponse = z.infer<typeof rubricExtractResponseSchema>;

/** Parse or return null; callers fail closed on null. */
export function parseAiResponse<T>(
  schema: z.ZodType<T>,
  value: unknown,
): T | null {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
