import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { requireSameOrigin } from '@/lib/request-security';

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

    const { title } = await request.json();
    const { id } = await params;

    const originalRubric = await prisma.rubric.findFirst({
      where: {
        id: id,
        createdById: userId,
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
        examId: originalRubric.examId,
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
    console.error('Error duplicating rubric:', error);
    return NextResponse.json(
      { error: 'Failed to duplicate rubric' },
      { status: 500 }
    );
  }
}
