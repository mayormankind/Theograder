import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { requireSameOrigin } from '@/lib/request-security';
import { consumeRateLimit, rateLimitedResponse } from '@/lib/rate-limit';
import { readJsonWithCap, JSON_BODY_CAPS } from '@/lib/body-cap';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const userId = session.userId;
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const limited = await consumeRateLimit({
      action: 'rubric-duplicate', identifiers: [`user:${userId}`],
      limit: 60, windowSeconds: 60 * 60,
    });
    if (!limited.allowed) return rateLimitedResponse(limited);
    const ownedCount = await prisma.rubric.count({ where: { createdById: userId } });
    if (ownedCount >= 500) {
      return NextResponse.json(
        { error: 'Rubric limit reached for this account' },
        { status: 409 },
      );
    }
    const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.small);
    if (bodyError) return bodyError;
    const body = (rawBody ?? {}) as { title?: unknown };
    const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 200) : '';
    const { id } = await params;

    const originalRubric = await prisma.rubric.findFirst({
      where: {
        id: id,
        OR: [{ createdById: userId }, { isTemplate: true }],
      },
      include: {
        questions: {
          include: {
            points: true,
          },
        },
      },
    });

    if (!originalRubric) {
      return NextResponse.json({ error: 'Original rubric not found' }, { status: 404 });
    }

    const duplicatedRubric = await prisma.rubric.create({
      data: {
        title: title || `${originalRubric.title} (Copy)`,
        description: originalRubric.description,
        totalMarks: originalRubric.totalMarks,
        createdById: userId,
        // A copy never steals the exam's active-rubric slot.
        examId: null,
        isActive: false,
        isTemplate: false,
        questions: {
          create: originalRubric.questions.map((q: { questionId: string; question: string; maxScore: number; points: { point: string; weight: number; maxScore: number }[] }) => ({
            questionId: q.questionId,
            question: q.question,
            maxScore: q.maxScore,
            points: {
              create: q.points.map((point: { point: string, weight: number, maxScore: number }) => ({
                point: point.point,
                weight: point.weight,
                maxScore: point.maxScore,
              })),
            },
          })),
        },
      },
      include: {
        questions: {
          include: {
            points: true,
          },
        },
      },
    });

    return NextResponse.json(duplicatedRubric, { status: 201 });
  } catch (error) {
    console.warn('[rubrics] duplicate failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json(
      { error: 'Failed to duplicate rubric' },
      { status: 500 }
    );
  }
}
