// src/app/api/results/route.ts
import { NextRequest, NextResponse } from "next/server";
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/session";
import { scorePercentage, sumCountedScores } from "@/lib/utils/result-totals";
import { isMissingReviewColumnError } from "@/lib/utils/segmentation-warnings";
import { withMissingColumnFallback } from "@/lib/db-compat";
import { requireSameOrigin, PRIVATE_NO_STORE } from "@/lib/request-security";
import { buildCsv } from "@/lib/security-text";
import { finalisationBlock } from "@/lib/finalisation";
import { duplicateMatricExists, lockExamRow } from "@/lib/exam-lock";
import { consumeRateLimits, rateLimitedResponse } from "@/lib/rate-limit";
// GET /api/results - List results with filtering and pagination

// Split a raw AI question label into its question number (digits) and part
// label (trailing letter, e.g. "Q1" -> { questionNumber: "1", partLabel: "" },
// "2(a)" -> { questionNumber: "2", partLabel: "a" }).
function parseQuestionLabel(label: string): {
  questionNumber: string;
  partLabel: string;
} {
  const trimmed = (label || "").trim();
  const match = trimmed.match(/^Q?(\d+)(?:\((\w)\))?$/i);
  if (match) {
    return {
      questionNumber: match[1],
      partLabel: match[2] ?? "",
    };
  }
  const digits = trimmed.match(/\d+/);
  return {
    questionNumber: digits ? digits[0] : trimmed,
    partLabel: "",
  };
}
export async function GET(request: NextRequest) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    const { searchParams } = new URL(request.url);
    const page = Math.min(Math.max(parseInt(searchParams.get("page") || "1") || 1, 1), 1000);
    const limit = Math.min(Math.max(parseInt(searchParams.get("limit") || "10") || 10, 1), 100);
    const examId = searchParams.get("examId");
    const status = searchParams.get("status");
    const scoreMin = searchParams.get("scoreMin");
    const scoreMax = searchParams.get("scoreMax");
    const studentId = searchParams.get("studentId")?.slice(0, 64);
    const scriptId = searchParams.get("scriptId");
    const exportFormat = searchParams.get("export"); // 'csv' or 'pdf'

    const skip = (page - 1) * limit;

    // Special case: Fetch specific result by scriptId for ResultsPageTwo
    if (scriptId) {
      // includeReviewFields=false is the pre-migration fallback: until
      // 20261211100000_add_needs_review is applied, selecting the new
      // columns throws P2022, so retry selecting every other column
      // explicitly and report needsReview=false / reviewReason=null.
      const where = { scriptId, gradedById: session.userId };
      // Always return the most recent grading for this script. (Re-grading
      // now replaces prior results, but this ordering also protects any
      // legacy duplicates from being shown non-deterministically.)
      const orderBy = { gradedAt: "desc" } as const;
      const script = { select: { studentId: true, studentName: true } } as const;
      const exam = {
        select: { title: true, courseCode: true, courseName: true },
      } as const;
      const fetchResult = (includeReviewFields: boolean) => {
        if (includeReviewFields) {
          return prisma.result.findFirst({
            where,
            orderBy,
            include: {
              script,
              exam,
              questions: {
                include: { rubricQuestion: { include: { points: true } } },
                orderBy: { questionId: "asc" },
              },
            },
          });
        }
        return prisma.result.findFirst({
          where,
          orderBy,
          include: {
            script,
            exam,
            questions: {
              select: {
                id: true,
                questionId: true,
                question: true,
                answer: true,
                score: true,
                maxScore: true,
                confidence: true,
                breakdown: true,
                feedback: true,
                overridden: true,
                originalScore: true,
                countedInTotal: true,
                excludedReason: true,
                attempted: true,
                answerFound: true,
                resultId: true,
                rubricQuestionId: true,
                rubricQuestion: { include: { points: true } },
              },
              orderBy: { questionId: "asc" },
            },
          },
        });
      };

      type ResultWithQuestions = Prisma.ResultGetPayload<{
        include: {
          script: { select: { studentId: true; studentName: true } };
          exam: { select: { title: true; courseCode: true; courseName: true } };
          questions: {
            include: { rubricQuestion: { include: { points: true } } };
          };
        };
      }>;

      // PR #5 db-compat fallback, kept alongside the review-field
      // fallback: if attempted/answerFound are also missing (migration
      // 20261210171500 not applied), the explicit-select fallback above
      // still selects them and fails, so retry omitting every
      // not-yet-migrated column and fill schema defaults back in.
      const fetchResultTolerant = async () => {
        const row = await prisma.result.findFirst({
          where,
          orderBy,
          include: {
            script,
            exam,
            questions: {
              omit: {
                attempted: true,
                answerFound: true,
                needsReview: true,
                reviewReason: true,
                documentOrder: true,
              },
              include: { rubricQuestion: { include: { points: true } } },
              orderBy: { questionId: "asc" },
            },
          },
        });
        if (!row) return row;
        return {
          ...row,
          questions: row.questions.map((q) => ({
            ...q,
            attempted: false,
            answerFound: false,
            needsReview: false,
            reviewReason: null,
            documentOrder: null,
          })),
        };
      };

      let result: ResultWithQuestions | null;
      try {
        result = (await fetchResult(true)) as ResultWithQuestions | null;
      } catch (error) {
        if (!isMissingReviewColumnError(error)) throw error;
        console.warn(
          "[results] needs_review columns missing (migration 20261211100000_add_needs_review not applied); " +
            "returning results without segmentation-warning flags",
        );
        try {
          const fallback = await fetchResult(false);
          result = fallback
            ? ({
                ...fallback,
                questions: fallback.questions.map((q) => ({
                  needsReview: false,
                  reviewReason: null,
                  documentOrder: null,
                  ...q,
                })),
              } as ResultWithQuestions)
            : null;
        } catch (fallbackError) {
          result = (await withMissingColumnFallback(
            () => Promise.reject(fallbackError),
            fetchResultTolerant,
            "question_results.attempted, question_results.answerFound, " +
              "question_results.needs_review, question_results.review_reason",
          )) as ResultWithQuestions | null;
        }
      }

      if (!result) {
        return NextResponse.json({ results: [] });
      }

      // Map to GradingResult shape expected by frontend
      const mappedResults = result.questions.map((q) => {
        const breakdown = (q.breakdown as unknown as Record<string, unknown>) || {};
        const similarities = (breakdown.similarities as number[]) || [];

        const avgSimilarity =
          similarities.length > 0
            ? similarities.reduce((sum: number, s: number) => sum + s, 0) /
              similarities.length
            : 0;

        const { questionNumber, partLabel } = parseQuestionLabel(q.questionId);
        const rubricPoints =
          q.rubricQuestion?.points?.map((p) => p.point) ?? [];

        // Align each concept to its rubric point by index and take that
        // point's stored similarity; fall back to the average similarity
        // when the concept has no matching rubric point.
        const similarityFor = (concept: string): number => {
          const idx = rubricPoints.indexOf(concept);
          return idx >= 0 && similarities[idx] !== undefined
            ? similarities[idx]
            : avgSimilarity;
        };

        const matchedConcepts = (breakdown.matchedConcepts as string[]) || [];
        const partialConcepts = (breakdown.partialConcepts as string[]) || [];
        const missingConcepts = (breakdown.missingConcepts as string[]) || [];

        return {
          questionId: q.id,
          questionNumber,
          partLabel,
          label: q.questionId,
          studentAnswer: q.answer || "",
          expectedAnswer:
            q.rubricQuestion?.points?.map((p) => p.point).join("; ") ?? "",
          questionText: q.rubricQuestion?.question || q.question || "",
          score: q.score,
          maxScore: q.maxScore,
          similarityScore: Math.round(avgSimilarity * 100),
          confidence: Math.round(q.confidence * 100),
          matchedConcepts,
          partialConcepts,
          missingConcepts,
          conceptSimilarities: [
            ...matchedConcepts.map((concept) => ({
              concept,
              similarity: similarityFor(concept),
              status: "matched" as const,
            })),
            ...partialConcepts.map((concept) => ({
              concept,
              similarity: similarityFor(concept),
              status: "partial" as const,
            })),
            ...missingConcepts.map((concept) => ({
              concept,
              similarity: similarityFor(concept),
              status: "missing" as const,
            })),
          ],
          countedInTotal: q.countedInTotal,
          excludedReason: q.excludedReason || null,
          // Lecturer-correction and attempt fields: the breakdown must be
          // able to show every question, including not-counted and
          // hand-corrected ones, instead of hiding them.
          overridden: q.overridden,
          originalScore: q.originalScore,
          feedback: q.feedback || null,
          attempted: q.attempted,
          answerFound: q.answerFound,
          // Segmentation warning persisted at grading time; false/null
          // for older rows and in the pre-migration fallback above.
          needsReview: q.needsReview ?? false,
          reviewReason: q.reviewReason ?? null,
          // Optional AI-service flag (not sent yet): the answer may have
          // been merged into another question during segmentation.
          suspectedMergedAnswer:
            breakdown.suspectedMergedAnswer === true ||
            breakdown.suspected_merged_answer === true ||
            breakdown.mergedAnswerSuspected === true,
        };
      });

      const selectionApplied = result.questions.some(
        q => !q.countedInTotal
      );

      return NextResponse.json({
        resultId: result.id,
        resultVersion: result.version,
        studentId: result.script?.studentId || "Not extracted",
        courseCode: result.exam?.courseCode || "",
        courseName: result.exam?.courseName || result.exam?.title || "",
        totalScore: result.totalScore,
        maxScore: result.maxScore,
        // Sum of the counted answers, so the UI can warn plainly if the
        // stored total and the counted answers ever disagree.
        countedTotal: sumCountedScores(result.questions),
        results: mappedResults,
        selectionApplied,
      });
    }

    // Build where clause
    const where: Prisma.ResultWhereInput = {
      gradedById: session.userId,
    };

    if (examId) {
      where.examId = examId;
    }

    if (status && status !== "ALL") {
      if (!["PENDING", "REVIEWED", "APPROVED", "REJECTED"].includes(status)) {
        return NextResponse.json({ error: "Invalid status" }, { status: 400 });
      }
      where.status = status as Prisma.EnumResultStatusFilter;
    }

    if (scoreMin || scoreMax) {
      const min = scoreMin ? Number(scoreMin) : undefined;
      const max = scoreMax ? Number(scoreMax) : undefined;
      if (
        (min !== undefined && !Number.isFinite(min)) ||
        (max !== undefined && !Number.isFinite(max))
      ) {
        return NextResponse.json({ error: "Invalid score filter" }, { status: 400 });
      }
      where.totalScore = {};
      if (min !== undefined) where.totalScore.gte = min;
      if (max !== undefined) where.totalScore.lte = max;
    }

    if (studentId) {
      where.script = {
        studentId: { contains: studentId, mode: "insensitive" },
      };
    }

    // If export format is requested, return all results without pagination
    if (exportFormat === "csv" || exportFormat === "pdf" || exportFormat === "json") {
      // Round 5: exports are the bulk-read path (up to 1000
      // results with question detail), so they are rate-limited
      // per user before any export query runs. PDF generation is
      // the expensive format and gets the tighter hourly cap;
      // both caps are consumed atomically.
      const exportLimited = await consumeRateLimits([
        {
          action: "results-export",
          identifiers: [`user:${session.userId}`],
          limit: 30,
          windowSeconds: 60 * 60,
        },
        ...(exportFormat === "pdf"
          ? [
              {
                action: "results-export-pdf",
                identifiers: [`user:${session.userId}`],
                limit: 10,
                windowSeconds: 60 * 60,
              },
            ]
          : []),
        {
          action: "results-export-daily",
          identifiers: [`user:${session.userId}`],
          limit: 100,
          windowSeconds: 24 * 60 * 60,
        },
      ]);
      if (!exportLimited.allowed) return rateLimitedResponse(exportLimited);
      // Never silently truncate an export: over the cap, refuse and
      // tell the lecturer to narrow the filter (e.g. by exam).
      const exportCount = await prisma.result.count({ where });
      if (exportCount > 1000) {
        return NextResponse.json(
          {
            error: `This export matches ${exportCount} results, over the 1000-result export limit. Filter by exam or status and export again.`,
            code: "EXPORT_TOO_LARGE",
            count: exportCount,
          },
          { status: 413 },
        );
      }
      if (exportFormat === "json") {
        // Missing-column fallback (PR #5 db-compat, extended for the
        // needs_review columns): the questions include selects every
        // QuestionResult column, so it would 500 on a DB where the
        // attempted/answerFound or needs_review migrations are pending.
        const results = await withMissingColumnFallback(
          () =>
            prisma.result.findMany({
              where,
              // 1001st row proves the count raced past the cap.
              take: 1001,
              include: {
            script: {
              select: {
                id: true,
                studentId: true,
                status: true,
              },
            },
            exam: {
              select: {
                id: true,
                title: true,
                courseCode: true,
                courseName: true,
                totalMarks: true,
              },
            },
                questions: {
                  include: {
                    rubricQuestion: {
                      include: {
                        points: true,
                      },
                    },
                  },
                  orderBy: {
                    questionId: "asc",
                  },
                },
              },
              orderBy: [{ exam: { title: "asc" } }, { script: { studentId: "asc" } }],
            }),
          async () => {
            const rows = await prisma.result.findMany({
              where,
              take: 1001,
              include: {
            script: {
              select: {
                id: true,
                studentId: true,
                status: true,
              },
            },
            exam: {
              select: {
                id: true,
                title: true,
                courseCode: true,
                courseName: true,
                totalMarks: true,
              },
            },
                questions: {
                  omit: {
                    attempted: true,
                    answerFound: true,
                    needsReview: true,
                    reviewReason: true,
                    documentOrder: true,
                  },
                  include: {
                    rubricQuestion: {
                      include: {
                        points: true,
                      },
                    },
                  },
                  orderBy: {
                    questionId: "asc",
                  },
                },
              },
              orderBy: [{ exam: { title: "asc" } }, { script: { studentId: "asc" } }],
            });
            return rows.map((row) => ({
              ...row,
              questions: row.questions.map((q) => ({
                ...q,
                attempted: false,
                answerFound: false,
                needsReview: false,
                reviewReason: null,
                documentOrder: null,
              })),
            }));
          },
          "question_results.attempted, question_results.answerFound, " +
            "question_results.needs_review, question_results.review_reason",
        );

        if (results.length > 1000) {
          return NextResponse.json(
            {
              error:
                "This export now matches over the 1000-result export limit. Filter by exam or status and export again.",
              code: "EXPORT_TOO_LARGE",
              count: results.length,
            },
            { status: 413 },
          );
        }
        // Map the breakdown JSON for easier consumption in the frontend
        const mappedResults = results.map((result) => {
          const mappedQuestions = result.questions.map((q) => {
            const breakdown = (q.breakdown as unknown as Record<string, unknown>) || {};
            const similarities = (breakdown.similarities as number[]) || [];
            const avgSimilarity =
              similarities.length > 0
                ? similarities.reduce((sum: number, s: number) => sum + s, 0) /
                  similarities.length
                : 0;

            // JSON export never carries full student answer text.
            const {
              answer: _answer,
              breakdown: _breakdown,
              rubricQuestion: _rubricQuestion,
              ...questionWithoutAnswer
            } = q as typeof q & { rubricQuestion?: unknown };
            void _breakdown;
            void _rubricQuestion;
            return {
              ...questionWithoutAnswer,
              answerPresent: Boolean(_answer),
              matchedConcepts: breakdown.matchedConcepts || [],
              partialConcepts: breakdown.partialConcepts || [],
              missingConcepts: breakdown.missingConcepts || [],
              similarityScore: Math.round(avgSimilarity * 100),
            };
          });

          return {
            ...result,
            questions: mappedQuestions,
          };
        });

        return NextResponse.json(
          { results: mappedResults },
          {
            headers: {
              ...PRIVATE_NO_STORE,
              "Content-Disposition": 'attachment; filename="results-export.json"',
            },
          },
        );
      }

      const fetchExportResults = (includeReview: boolean) =>
        prisma.result.findMany({
        where,
        take: 1001,
        include: {
          script: {
            select: {
              studentId: true,
              studentName: true,
            },
          },
          exam: {
            select: {
              id: true,
              title: true,
              courseCode: true,
              courseName: true,
              totalMarks: true,
            },
          },
          questions: {
            select: {
              questionId: true,
              question: true,
              score: true,
              maxScore: true,
              confidence: true,
              countedInTotal: true,
              ...(includeReview ? { needsReview: true } : {}),
            },
            orderBy: {
              questionId: "asc",
            },
          },
        },
        orderBy: [{ exam: { title: "asc" } }, { script: { studentId: "asc" } }],
      });
      // Tolerate a DB where the needs_review migration is still
      // pending: retry without that column instead of 500ing.
      const results = await withMissingColumnFallback(
        () => fetchExportResults(true),
        async () => {
          const rows = await fetchExportResults(false);
          return rows.map((row) => ({
            ...row,
            questions: row.questions.map((q) => ({ ...q, needsReview: q.needsReview ?? false })),
          }));
        },
        "question_results.needs_review",
      );

      if (results.length > 1000) {
        return NextResponse.json(
          {
            error:
              "This export now matches over the 1000-result export limit. Filter by exam or status and export again.",
            code: "EXPORT_TOO_LARGE",
            count: results.length,
          },
          { status: 413 },
        );
      }
      if (exportFormat === "csv") {
        return generateCSVExport(results);
      } else if (exportFormat === "pdf") {
        return generatePDFExport(results);
      }
    }

    // Normal paginated response
    const [results, total] = await Promise.all([
      prisma.result.findMany({
        where,
        skip,
        take: limit,
        include: {
          script: {
            select: {
              id: true,
              studentId: true,
              studentName: true,
              originalName: true,
              status: true,
            },
          },
          exam: {
            select: {
              id: true,
              title: true,
              courseCode: true,
              courseName: true,
              totalMarks: true,
            },
          },
          _count: {
            select: {
              questions: true,
            },
          },
        },
        orderBy: { gradedAt: "desc" },
      }),
      prisma.result.count({ where }),
    ]);

    return NextResponse.json({
      results,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.warn("[results] fetch failed", { error: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json(
      { error: "Failed to fetch results" },
      { status: 500 },
    );
  }
}

// Shape returned by the CSV/PDF prisma query
interface ExportResult {
  totalScore: number;
  maxScore: number;
  confidence: number | null;
  status: string;
  gradedAt: Date;
  script: {
    studentId: string | null;
    studentName: string | null;
  };
  exam: {
    id: string;
    title: string;
    courseCode: string | null;
    courseName: string | null;
    totalMarks: number;
  };
  questions: {
    questionId: string;
    score: number;
    maxScore: number;
    confidence: number;
    countedInTotal: boolean;
    needsReview: boolean;
  }[];
}

// Helper function to generate CSV export
function generateCSVExport(results: ExportResult[]) {
  const headers = [
    "Matric Number", "Exam Title", "Course Code", "Total Score",
    "Max Score", "Percentage", "Confidence", "Status", "Graded Date",
  ];
  const csvContent = buildCsv(
    headers,
    results.map((result) => [
      result.script.studentId || "",
      result.exam.title,
      result.exam.courseCode || "",
      result.totalScore,
      result.maxScore,
      scorePercentage(result.totalScore, result.maxScore) !== null
        ? `${scorePercentage(result.totalScore, result.maxScore)!.toFixed(2)}%`
        : "",
      result.confidence?.toFixed(3) || "",
      result.status,
      result.gradedAt.toISOString(),
    ]),
  );
  return new NextResponse(csvContent, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="results-export-${new Date().toISOString().split("T")[0]}.csv"`,
      ...PRIVATE_NO_STORE,
    },
  });
}

// Helper function to generate PDF export.
// Root cause of the preview HTTP 500: jspdf-autotable v5 no longer
// attaches doc.autoTable() as a side effect, so the old cast call
// threw "doc.autoTable is not a function". The shared design core
// imports autoTable(doc, ...) properly and is also used by the
// browser exports, so server and client PDFs match.
async function generatePDFExport(results: ExportResult[]) {
  const { createOverallPdf } = await import("@/lib/pdf-design");
  const { readFile } = await import("fs/promises");
  const path = await import("path");

  let logoDataUrl: string | null = null;
  try {
    const logo = await readFile(path.join(process.cwd(), "public", "logo.png"));
    logoDataUrl = `data:image/png;base64,${logo.toString("base64")}`;
  } catch {
    // Logo is decoration; never fail an export over it.
  }

  const courses = [
    ...new Set(
      results
        .map((r) => [r.exam.courseCode, r.exam.courseName].filter(Boolean).join(" · "))
        .filter(Boolean),
    ),
  ];
  const doc = createOverallPdf(
    results.map((result) => ({
      studentId: result.script.studentId,
      studentName: result.script.studentName,
      examTitle: result.exam.title,
      courseCode: result.exam.courseCode,
      courseName: result.exam.courseName,
      totalScore: result.totalScore,
      maxScore: result.maxScore,
      confidence: result.confidence,
      status: result.status,
      needsReviewCount: result.questions.filter((q) => q.needsReview).length,
      countedCount: result.questions.filter((q) => q.countedInTotal).length,
      questionCount: result.questions.length,
    })),
    { title: courses.length === 1 ? courses[0] : "All examinations" },
    logoDataUrl,
  );

  const pdfBuffer = doc.output("arraybuffer");

  return new NextResponse(pdfBuffer, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="theograder-results-summary-${new Date().toISOString().split("T")[0]}.pdf"`,
      ...PRIVATE_NO_STORE,
    },
  });
}

// PUT /api/results - Bulk approve/reject results.
// Every result needs its CAS version (expectedVersions[id]);
// version-less or stale entries are blocked, never mutated.
export async function PUT(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.small);
    if (bodyError) return bodyError;
    const body = (rawBody ?? {}) as {
      status?: 'APPROVED' | 'REJECTED';
      resultIds?: unknown;
      acknowledgeReview?: unknown;
      expectedVersions?: unknown;
    };
    const resultIds: string[] = Array.isArray(body?.resultIds)
      ? [...new Set<string>(body.resultIds.filter((id: unknown): id is string =>
          typeof id === "string" && id.length <= 64))]
      : [];
    const status = body?.status;
    if (resultIds.length === 0 || resultIds.length > 200) {
      return NextResponse.json(
        { error: "Result IDs are required" },
        { status: 400 },
      );
    }
    if (!status || !["APPROVED", "REJECTED"].includes(status)) {
      return NextResponse.json(
        { error: "Invalid status. Must be APPROVED or REJECTED" },
        { status: 400 },
      );
    }
    const expectedVersions =
      body.expectedVersions &&
      typeof body.expectedVersions === "object" &&
      !Array.isArray(body.expectedVersions)
        ? (body.expectedVersions as Record<string, unknown>)
        : {};
    const expectedVersionFor = (id: string): number | null => {
      const value = expectedVersions[id];
      return typeof value === "number" && Number.isInteger(value) && value >= 1
        ? value
        : null;
    };

    const candidates = await prisma.result.findMany({
      where: { id: { in: resultIds }, gradedById: session.userId },
      select: {
        id: true, scriptId: true, totalScore: true, maxScore: true,
        version: true,
        script: { select: { studentId: true, status: true, examId: true } },
        questions: {
          select: {
            score: true, maxScore: true,
            countedInTotal: true, needsReview: true,
          },
        },
      },
    }).catch(async () => {
      const rows = await prisma.result.findMany({
        where: { id: { in: resultIds }, gradedById: session.userId },
        select: {
          id: true, scriptId: true, totalScore: true, maxScore: true,
          script: { select: { studentId: true, status: true, examId: true } },
          questions: {
            select: { score: true, maxScore: true, countedInTotal: true },
          },
        },
      });
      return rows.map((row) => ({
        ...row,
        version: 1,
        questions: row.questions.map((q) => ({ ...q, needsReview: false })),
      }));
    });

    const acknowledgeReview = body.acknowledgeReview === true;
    const blocked: Array<{ id: string; code: string; message: string }> = [];
    const approvable: typeof candidates = [];
    for (const candidate of candidates) {
      const expected = expectedVersionFor(candidate.id);
      if (expected === null || expected !== candidate.version) {
        blocked.push({
          id: candidate.id,
          code: "RESULT_VERSION_CONFLICT",
          message: "This result changed since you opened it. Reload and try again.",
        });
        continue;
      }
      if (candidate.script.status === "PROCESSING") {
        blocked.push({
          id: candidate.id,
          code: "SCRIPT_PROCESSING",
          message: "This script is being re-graded. Wait for grading to finish, then reload.",
        });
        continue;
      }
      if (status === "APPROVED") {
        const duplicate = candidate.script.studentId
          ? await prisma.script.findFirst({
              where: {
                examId: candidate.script.examId,
                studentId: candidate.script.studentId,
                id: { not: candidate.scriptId },
              },
              select: { id: true },
            })
          : null;
        const block = finalisationBlock({
          studentId: candidate.script.studentId,
          duplicateMatric: Boolean(duplicate),
          totalScore: candidate.totalScore,
          maxScore: candidate.maxScore,
          questions: candidate.questions,
          acknowledgeReview,
        });
        if (block) {
          blocked.push({ id: candidate.id, ...block });
          continue;
        }
      }
      approvable.push(candidate);
    }
    const found = new Set(candidates.map((c) => c.id));
    for (const id of resultIds) {
      if (!found.has(id)) {
        blocked.push({ id, code: "NOT_FOUND", message: "Result not found or access denied." });
      }
    }
    // Per-result CAS under the exam lock then the script row
    // lock (round 5), with a fresh duplicate-matric re-check
    // inside the transaction: a concurrent matric correction or
    // approval in the same exam serialises against this write
    // instead of racing the pre-check above.
    let updatedCount = 0;
    for (const candidate of approvable) {
      const expected = expectedVersionFor(candidate.id) as number;
      const outcome = await prisma.$transaction(async (tx) => {
        if (
          !(await lockExamRow(tx, candidate.script.examId, session.userId!))
        ) {
          return { count: 0, block: null as null | { code: string; message: string } };
        }
        const lockedScript = await tx.$queryRaw<Array<{ status: string }>>`
          SELECT "status" FROM "scripts"
          WHERE "id" = ${candidate.scriptId}
          FOR UPDATE`;
        if (
          lockedScript.length !== 1 ||
          lockedScript[0].status === "PROCESSING"
        ) {
          return { count: 0, block: null };
        }
        if (status === "APPROVED") {
          const freshScript = await tx.script.findFirst({
            where: { id: candidate.scriptId },
            select: { studentId: true, examId: true },
          });
          if (!freshScript || freshScript.examId !== candidate.script.examId) {
            return { count: 0, block: null };
          }
          const duplicate = freshScript.studentId
            ? await duplicateMatricExists(tx, {
                examId: freshScript.examId,
                studentId: freshScript.studentId,
                excludeScriptId: candidate.scriptId,
              })
            : false;
          const block = finalisationBlock({
            studentId: freshScript.studentId,
            duplicateMatric: duplicate,
            totalScore: candidate.totalScore,
            maxScore: candidate.maxScore,
            questions: candidate.questions,
            acknowledgeReview,
          });
          if (block) return { count: 0, block };
        }
        const cas = await tx.result.updateMany({
          where: {
            id: candidate.id, gradedById: session.userId,
            version: expected,
          },
          data: {
            status,
            version: { increment: 1 },
            ...(status === "APPROVED" && acknowledgeReview
              ? { reviewAcknowledgedAt: new Date() }
              : {}),
          },
        });
        if (cas.count === 1 && status === "APPROVED") {
          await tx.script.updateMany({
            where: {
              id: candidate.scriptId,
              status: { not: "PROCESSING" },
            },
            data: { status: "GRADED" },
          });
        }
        return { count: cas.count, block: null };
      });
      if (outcome.count === 1) updatedCount += 1;
      else if (outcome.block) {
        blocked.push({ id: candidate.id, ...outcome.block });
      } else {
        blocked.push({
          id: candidate.id,
          code: "RESULT_VERSION_CONFLICT",
          message: "This result changed since you opened it. Reload and try again.",
        });
      }
    }
    return NextResponse.json({
      message: `Successfully ${status === "APPROVED" ? "approved" : "rejected"} ${updatedCount} results`,
      updatedCount,
      blocked,
    });
  } catch (error) {
    console.warn("[results] update failed", { error: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json(
      { error: "Failed to update results" },
      { status: 500 },
    );
  }
}
