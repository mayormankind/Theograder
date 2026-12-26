import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';

// GET /api/dashboard/stats - Get dashboard statistics for authenticated user
export async function GET(request: NextRequest) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    // All DB queries in a single parallel batch
    const [
      totalExams,
      totalScriptsGraded,
      pendingReview,
      avgConfidence,
      nextReview,
      recentActivity,
      gradingTrends,
      examsByStatus,
      scoreDistribution,
    ] = await Promise.all([
      // Total exams created by user
      prisma.exam.count({
        where: {
          createdById: session.userId,
        },
      }),

      // Total scripts graded by user
      prisma.result.count({
        where: {
          gradedById: session.userId,
        },
      }),

      // Pending review count
      prisma.result.count({
        where: {
          gradedById: session.userId,
          status: 'PENDING',
        },
      }),

      // Average confidence score
      prisma.result.aggregate({
        where: {
          gradedById: session.userId,
        },
        _avg: {
          confidence: true,
        },
      }),

      // Oldest script still waiting on the lecturer, so the review
      // queue button opens that exact result instead of a generic list.
      prisma.result.findFirst({
        where: {
          gradedById: session.userId,
          status: 'PENDING',
        },
        orderBy: {
          gradedAt: 'asc',
        },
        select: {
          scriptId: true,
        },
      }),

      // Recent activity (last 12 non-login activities, so sign-ins don't
      // crowd out grading/upload/review events and the client can group
      // repeated grading runs and still show five distinct rows)
      prisma.activityLog.findMany({
        where: {
          userId: session.userId,
          action: { not: 'USER_LOGIN' },
        },
        orderBy: {
          createdAt: 'desc',
        },
        take: 12,
        select: {
          id: true,
          action: true,
          resource: true,
          resourceId: true,
          metadata: true,
          createdAt: true,
        },
      }),

      // Grading trends (queried over the last 30 days, but the chart below
      // only displays the last 7 days, so it is labelled "past 7 days")
      prisma.$queryRaw<Array<{ date: Date; count: number; avg_confidence: number | null }>>(Prisma.sql`
        SELECT
          DATE("gradedAt")   AS date,
          COUNT(id)::int     AS count,
          AVG(confidence)    AS avg_confidence
        FROM results
        WHERE "gradedById" = ${session.userId}
          AND "gradedAt" >= ${new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)}
        GROUP BY DATE("gradedAt")
        ORDER BY date ASC
      `),

      // Exams by status
      prisma.exam.groupBy({
        by: ['status'],
        where: {
          createdById: session.userId,
        },
        _count: {
          id: true,
        },
      }),

      // Score distribution — joins exams so we avoid a second round-trip.
      // Denominator is the per-script selection max stored on each result
      // (e.g. 60 for answer-any-3-of-5 at 20 marks each), averaged per exam;
      // exam.totalMarks (e.g. 100) is only the fallback when no result
      // carries a maxScore.
      prisma.$queryRaw<Array<{ examId: string; examTitle: string; totalMarks: number; avgScore: number | null; avgMaxScore: number | null }>>(Prisma.sql`
        SELECT
          r."examId",
          e.title          AS "examTitle",
          e."totalMarks",
          AVG(r."totalScore") AS "avgScore",
          AVG(r."maxScore")   AS "avgMaxScore"
        FROM results r
        JOIN exams e ON e.id = r."examId"
        WHERE r."gradedById" = ${session.userId}
        GROUP BY r."examId", e.title, e."totalMarks"
      `),
    ]);

    // Format grading trends for chart display
    const trends = gradingTrends.map(row => ({
      date: row.date instanceof Date
        ? row.date.toISOString().split('T')[0]
        : String(row.date),
      count: Number(row.count),
      avgConfidence: row.avg_confidence ?? 0,
    }));


    // Format exams by status
    const examStatusCounts = examsByStatus.reduce((acc, item) => {
      acc[item.status] = item._count.id;
      return acc;
    }, {} as Record<string, number>);

    // Format score distribution into standard buckets
    const bucketCounts = {
      '0–40': 0,
      '41–50': 0,
      '51–60': 0,
      '61–70': 0,
      '71–100': 0,
    };
    
    scoreDistribution.forEach(stat => {
      // Selection max where available, exam totalMarks only as fallback.
      const denominator = stat.avgMaxScore && stat.avgMaxScore > 0
        ? stat.avgMaxScore
        : stat.totalMarks;
      if (denominator > 0) {
        const percentage = ((stat.avgScore || 0) / denominator) * 100;
        if (percentage <= 40) bucketCounts['0–40']++;
        else if (percentage <= 50) bucketCounts['41–50']++;
        else if (percentage <= 60) bucketCounts['51–60']++;
        else if (percentage <= 70) bucketCounts['61–70']++;
        else bucketCounts['71–100']++;
      }
    });

    const scoreStats = [
      { examTitle: '0–40', percentage: bucketCounts['0–40'] },
      { examTitle: '41–50', percentage: bucketCounts['41–50'] },
      { examTitle: '51–60', percentage: bucketCounts['51–60'] },
      { examTitle: '61–70', percentage: bucketCounts['61–70'] },
      { examTitle: '71–100', percentage: bucketCounts['71–100'] },
    ];

    // Build the last 7 days
    const last7Days: { date: string; count: number; avgConfidence: number; uploaded: number; processed: number }[] = [];
    const today = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const dateStr = d.toLocaleDateString('en-US', { weekday: 'short' }); // e.g. "Mon"
      last7Days.push({
        date: dateStr,
        count: 0,
        avgConfidence: 0,
        uploaded: 0,
        processed: 0,
      });
    }

    // Map trending data into the 7 days
    trends.forEach(trend => {
      const d = new Date(trend.date);
      const dateStr = d.toLocaleDateString('en-US', { weekday: 'short' });
      const dayData = last7Days.find(d => d.date === dateStr);
      if (dayData) {
        dayData.count += trend.count;
        dayData.processed += trend.count;
        // Basic moving average for confidence
        dayData.avgConfidence = dayData.avgConfidence === 0 
          ? trend.avgConfidence 
          : (dayData.avgConfidence + trend.avgConfidence) / 2;
      }
    });

    // Enrich activity rows for display: the log stores machine values
    // (action "SCRIPT_UPLOADED", resource "SCRIPT"), so resolve the exam
    // title, script matric number, batch count and result score the row
    // already references. Read-only; raw metadata is not sent to the client.
    const metaOf = (row: (typeof recentActivity)[number]) =>
      (row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, unknown>)
        : {}) as Record<string, unknown>;
    const examIds = new Set<string>();
    const scriptIds = new Set<string>();
    const resultIds = new Set<string>();
    for (const row of recentActivity) {
      const meta = metaOf(row);
      if (typeof meta.examId === 'string') examIds.add(meta.examId);
      if (row.resource === 'EXAM' && row.resourceId) examIds.add(row.resourceId);
      if (row.action === 'UPLOAD' || row.action === 'SCRIPT_UPLOADED') {
        if (row.resourceId) examIds.add(row.resourceId);
      }
      if (row.action === 'GRADING_COMPLETED' || row.action === 'UPDATE') {
        if (row.resourceId) scriptIds.add(row.resourceId);
      }
      if (row.resource === 'RESULT' && row.resourceId) resultIds.add(row.resourceId);
    }
    const [activityExams, activityScripts, activityResults] = await Promise.all([
      examIds.size
        ? prisma.exam.findMany({
            where: { id: { in: [...examIds] }, createdById: session.userId },
            select: { id: true, title: true },
          })
        : Promise.resolve([]),
      scriptIds.size
        ? prisma.script.findMany({
            where: { id: { in: [...scriptIds] }, exam: { createdById: session.userId } },
            select: {
              id: true,
              studentId: true,
              examId: true,
              exam: { select: { title: true } },
              results: {
                where: { gradedById: session.userId },
                orderBy: { gradedAt: 'desc' },
                take: 1,
                select: { totalScore: true, maxScore: true, status: true },
              },
            },
          })
        : Promise.resolve([]),
      resultIds.size
        ? prisma.result.findMany({
            where: { id: { in: [...resultIds] }, gradedById: session.userId },
            select: {
              id: true,
              scriptId: true,
              examId: true,
              totalScore: true,
              maxScore: true,
              status: true,
              exam: { select: { title: true } },
              script: { select: { studentId: true } },
            },
          })
        : Promise.resolve([]),
    ]);
    const examTitleById = new Map(activityExams.map((e) => [e.id, e.title]));
    const scriptById = new Map(activityScripts.map((s) => [s.id, s]));
    const resultById = new Map(activityResults.map((r) => [r.id, r]));
    const enrichedActivity = recentActivity.map((row) => {
      const meta = metaOf(row);
      const script = row.resourceId ? scriptById.get(row.resourceId) : undefined;
      const result = row.resourceId ? resultById.get(row.resourceId) : undefined;
      const latestResult = script?.results[0];
      const metaString = (...keys: string[]) => {
        for (const key of keys) {
          if (typeof meta[key] === 'string' && (meta[key] as string).trim()) {
            return (meta[key] as string).trim();
          }
        }
        return null;
      };
      return {
        id: row.id,
        action: row.action,
        createdAt: row.createdAt,
        // Specific destination for Review/View links: the results page
        // opens ?scriptId= directly. Upload rows log the exam id as
        // resourceId, so only script/result rows claim a scriptId.
        scriptId:
          result?.scriptId ??
          (script ? script.id : null) ??
          metaString('scriptId'),
        examId:
          result?.examId ??
          script?.examId ??
          metaString('examId') ??
          (row.resource === 'EXAM' ? row.resourceId : null),
        examTitle:
          (typeof meta.examTitle === 'string' ? meta.examTitle : null) ??
          (typeof meta.examId === 'string' ? examTitleById.get(meta.examId) : undefined) ??
          (row.resourceId ? examTitleById.get(row.resourceId) : undefined) ??
          script?.exam.title ??
          result?.exam.title ??
          null,
        scriptLabel: script?.studentId ?? result?.script.studentId ?? null,
        count: typeof meta.count === 'number' ? meta.count : null,
        totalScore: result?.totalScore ?? latestResult?.totalScore ?? null,
        maxScore: result?.maxScore ?? latestResult?.maxScore ?? null,
        resultStatus:
          (typeof meta.status === 'string' ? meta.status : null) ??
          result?.status ??
          latestResult?.status ??
          null,
        previousScore: typeof meta.previousScore === 'number' ? meta.previousScore : null,
        newScore: typeof meta.newScore === 'number' ? meta.newScore : null,
        oldMatric: metaString('oldValue', 'previousValue', 'oldMatric'),
        newMatric: metaString('newValue', 'newMatric', 'studentId'),
      };
    });

    return NextResponse.json({
      overview: {
        totalExams,
        totalScriptsGraded,
        pendingReview,
        nextReviewScriptId: nextReview?.scriptId ?? null,
        avgConfidence: avgConfidence._avg.confidence || 0,
      },
      recentActivity: enrichedActivity,
      gradingTrends: last7Days,
      examStatusCounts,
      scoreDistribution: scoreStats,
    });


  } catch (error) {
    console.warn('[dashboard] stats failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json(
      { error: 'Failed to fetch dashboard statistics' },
      { status: 500 }
    );
  }
}
