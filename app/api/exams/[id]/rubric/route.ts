import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { withMissingColumnFallback } from '@/lib/db-compat';
import { ACTIVE_RUBRIC_ORDER } from '@/lib/rubric-ownership';

// GET /api/exams/[id]/rubric - Get the rubric for an exam
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    
    const { id } = await params;

    // Verify exam belongs to user. A bare findFirst selects every Exam
    // column, including selectionMaxScore, which does not exist on the live
    // DB until migration 20261210161858 is applied. Retry without it; the
    // row is only used as an existence check. Remove the fallback once the
    // migration is deployed.
    const exam = await withMissingColumnFallback(
      () =>
        prisma.exam.findFirst({
          where: {
            id: id,
            createdById: session.userId,
          },
        }),
      () =>
        prisma.exam.findFirst({
          where: {
            id: id,
            createdById: session.userId,
          },
          omit: { selectionMaxScore: true },
        }),
      "exams.selectionMaxScore",
    );

    if (!exam) {
      return NextResponse.json({ error: 'Exam not found or access denied' }, { status: 404 });
    }

    const rubric = await prisma.rubric.findFirst({
      where: {
        examId: id,
        createdById: session.userId,
      },
      orderBy: [...ACTIVE_RUBRIC_ORDER],
      include: {
        questions: {
          include: {
            points: true,
          },
          orderBy: { questionId: 'asc' },
        },
      },
    });

    if (!rubric) {
      return NextResponse.json({ error: 'No rubric found for this exam' }, { status: 404 });
    }

    return NextResponse.json(rubric);
  } catch (error) {
    console.warn('[exams] rubric fetch failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json(
      { error: 'Failed to fetch rubric' },
      { status: 500 }
    );
  }
}
