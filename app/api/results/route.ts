// src/app/api/results/route.ts
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/session";
import { withMissingColumnFallback } from "@/lib/db-compat";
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
    const page = parseInt(searchParams.get("page") || "1");
    const limit = parseInt(searchParams.get("limit") || "10");
    const examId = searchParams.get("examId");
    const status = searchParams.get("status");
    const scoreMin = searchParams.get("scoreMin");
    const scoreMax = searchParams.get("scoreMax");
    const studentId = searchParams.get("studentId");
    const scriptId = searchParams.get("scriptId");
    const exportFormat = searchParams.get("export"); // 'csv' or 'pdf'

    const skip = (page - 1) * limit;

    // Special case: Fetch specific result by scriptId for ResultsPageTwo
    if (scriptId) {
      // The questions include selects every QuestionResult column, including
      // attempted/answerFound, which do not exist on the live DB until
      // migration 20261210171500 is applied. Retry without them so the
      // Results page loads instead of 500ing; the page never reads those
      // two fields. Remove the fallback once the migration is deployed.
      const result = await withMissingColumnFallback(
        () =>
          prisma.result.findFirst({
            where: { scriptId, gradedById: session.userId },
            // Always return the most recent grading for this script. (Re-grading
            // now replaces prior results, but this ordering also protects any
            // legacy duplicates from being shown non-deterministically.)
            orderBy: { gradedAt: "desc" },
            include: {
              script: {
                select: {
                  studentId: true,
                  studentName: true,
                },
              },
              exam: {
                select: {
                  title: true,
                  courseCode: true,
                  courseName: true,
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
          }),
        async () => {
          const row = await prisma.result.findFirst({
            where: { scriptId, gradedById: session.userId },
            orderBy: { gradedAt: "desc" },
            include: {
              script: {
                select: {
                  studentId: true,
                  studentName: true,
                },
              },
              exam: {
                select: {
                  title: true,
                  courseCode: true,
                  courseName: true,
                },
              },
              questions: {
                omit: { attempted: true, answerFound: true },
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
          });
          // Fill the omitted columns back in with their schema defaults so
          // both branches return the same shape.
          if (!row) return row;
          return {
            ...row,
            questions: row.questions.map((q) => ({
              ...q,
              attempted: false,
              answerFound: false,
            })),
          };
        },
        "question_results.attempted, question_results.answerFound",
      );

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
        };
      });

      const selectionApplied = result.questions.some(
        q => !q.countedInTotal
      );

      return NextResponse.json({
        resultId: result.id,
        studentId: result.script?.studentId || "Not extracted",
        courseCode: result.exam?.courseCode || "",
        courseName: result.exam?.courseName || result.exam?.title || "",
        totalScore: result.totalScore,
        maxScore: result.maxScore,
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
      where.status = status as Prisma.EnumResultStatusFilter;
    }

    if (scoreMin || scoreMax) {
      where.totalScore = {};
      if (scoreMin) where.totalScore.gte = parseFloat(scoreMin);
      if (scoreMax) where.totalScore.lte = parseFloat(scoreMax);
    }

    if (studentId) {
      where.script = {
        studentId: { contains: studentId, mode: "insensitive" },
      };
    }

    // If export format is requested, return all results without pagination
    if (exportFormat === "csv" || exportFormat === "pdf" || exportFormat === "json") {
      if (exportFormat === "json") {
        // Same missing-column fallback as the scriptId branch above: the
        // questions include would otherwise 500 on the unmigrated live DB.
        const results = await withMissingColumnFallback(
          () =>
            prisma.result.findMany({
              where,
              include: {
                script: {
                  select: {
                    id: true,
                    filename: true,
                    originalName: true,
                    studentId: true,
                    studentName: true,
                    extractedText: true,
                    filePath: true,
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
              include: {
                script: {
                  select: {
                    id: true,
                    filename: true,
                    originalName: true,
                    studentId: true,
                    studentName: true,
                    extractedText: true,
                    filePath: true,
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
                  omit: { attempted: true, answerFound: true },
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
            // Fill the omitted columns back in with their schema defaults so
            // both branches return the same shape.
            return rows.map((row) => ({
              ...row,
              questions: row.questions.map((q) => ({
                ...q,
                attempted: false,
                answerFound: false,
              })),
            }));
          },
          "question_results.attempted, question_results.answerFound",
        );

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

            return {
              ...q,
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

        return NextResponse.json({ results: mappedResults });
      }

      const results = await prisma.result.findMany({
        where,
        include: {
          script: {
            select: {
              studentId: true,
              studentName: true,
              originalName: true,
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
            },
            orderBy: {
              questionId: "asc",
            },
          },
        },
        orderBy: [{ exam: { title: "asc" } }, { script: { studentId: "asc" } }],
      });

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
    console.error("Error fetching results:", error);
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
    originalName: string | null;
  };
  exam: {
    id: string;
    title: string;
    courseCode: string | null;
    courseName: string | null;
    totalMarks: number;
  };
}

// Helper function to generate CSV export
function generateCSVExport(results: ExportResult[]) {
  const headers = [
    "Matric Number",
    "Exam Title",
    "Course Code",
    "Total Score",
    "Max Score",
    "Percentage",
    "Confidence",
    "Status",
    "Graded Date",
  ];

  const csvRows = [
    headers.join(","),
    ...results.map((result) =>
      [
        `"${result.script.studentId || ""}"`,
        `"${result.exam.title}"`,
        `"${result.exam.courseCode || ""}"`,
        result.totalScore,
        result.maxScore,
        `${((result.totalScore / result.maxScore) * 100).toFixed(2)}%`,
        result.confidence?.toFixed(3) || "",
        result.status,
        `"${result.gradedAt.toISOString()}"`,
      ].join(","),
    ),
  ];

  const csvContent = csvRows.join("\n");

  return new NextResponse(csvContent, {
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="results-export-${new Date().toISOString().split("T")[0]}.csv"`,
    },
  });
}

// Helper function to generate PDF export
async function generatePDFExport(results: ExportResult[]) {
  const { jsPDF } = await import('jspdf');
  await import('jspdf-autotable');
  const doc = new jsPDF();

  // Title
  doc.setFontSize(20);
  doc.setTextColor(15, 31, 61); // #0f1f3d
  doc.text("TheoGrader - Results Export", 14, 22);

  doc.setFontSize(11);
  doc.setTextColor(100);
  doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 30);

  const tableData = results.map((result) => [
    result.script.studentId || "N/A",
    result.exam.title,
    `${result.totalScore}/${result.maxScore}`,
    `${((result.totalScore / result.maxScore) * 100).toFixed(2)}%`,
    result.confidence?.toFixed(2) || "N/A",
    result.status,
  ]);

  (doc as unknown as { autoTable: (opts: unknown) => void }).autoTable({
    startY: 36,
    head: [
      ["Matric Number", "Exam", "Score", "%", "Confidence", "Status"],
    ],
    body: tableData,
    theme: "grid",
    headStyles: { fillColor: [15, 31, 61] },
    styles: { fontSize: 9 },
  });

  const pdfBuffer = doc.output("arraybuffer");

  return new NextResponse(pdfBuffer, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="results-export-${new Date().toISOString().split("T")[0]}.pdf"`,
    },
  });
}

// PUT /api/results - Bulk approve results
export async function PUT(request: NextRequest) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    const { resultIds, status } = await request.json();

    if (!resultIds || !Array.isArray(resultIds) || resultIds.length === 0) {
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

    // Update results in bulk
    const updatedResults = await prisma.result.updateMany({
      where: {
        id: { in: resultIds },
        gradedById: session.userId,
      },
      data: {
        status,
      },
    });

    return NextResponse.json({
      message: `Successfully ${status.toLowerCase()} ${updatedResults.count} results`,
      updatedCount: updatedResults.count,
    });
  } catch (error) {
    console.error("Error updating results:", error);
    return NextResponse.json(
      { error: "Failed to update results" },
      { status: 500 },
    );
  }
}
