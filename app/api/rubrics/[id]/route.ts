// app/api/rubrics/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { requireSameOrigin } from '@/lib/request-security';
import { rubricVisibleWhere } from '@/lib/rubric-ownership';

const updateRubricSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  examId: z.string().max(64).nullable().optional(),
  isTemplate: z.boolean().optional(),
  questions: z.array(z.object({
    id: z.string().max(64).optional(),
    questionId: z.string().max(32).optional(),
    question: z.string().min(1).max(5000),
    maxScore: z.number().int().min(1).max(1000),
    points: z.array(z.object({
      id: z.string().max(64).optional(),
      point: z.string().min(1).max(2000),
      weight: z.number().min(0).max(100).default(1.0),
      maxScore: z.number().min(0).max(1000),
    })).max(50).optional().default([]),
  })).max(100).optional(),
});

// GET /api/rubrics/[id] - Get a single rubric
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    
    const { id } = await params;

    const rubric = await prisma.rubric.findFirst({
      where: rubricVisibleWhere(session.userId!, id),
      include: {
        questions: {
          include: {
            points: true,
          },
          orderBy: {
            questionId: 'asc',
          },
        },
        exam: {
          select: {
            id: true,
            title: true,
            courseCode: true,
            courseName: true,
            createdById: true,
          },
        },
        _count: {
          select: {
            questions: true,
          },
        },
      },
    });

    if (!rubric) {
      return NextResponse.json(
        { error: 'Rubric not found' },
        { status: 404 }
      );
    }
    // A template linked to someone else's exam must not disclose it,
    // nor its owner's id.
    const { exam, createdById, ...rest } = rubric;
    return NextResponse.json({
      ...rest,
      ...(createdById === session.userId ? { createdById } : {}),
      exam: exam && exam.createdById === session.userId
        ? { id: exam.id, title: exam.title, courseCode: exam.courseCode, courseName: exam.courseName }
        : null,
    });
  } catch (error) {
    console.warn('[rubrics] fetching rubric failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json(
      { error: 'Failed to fetch rubric' },
      { status: 500 }
    );
  }
}

// PUT /api/rubrics/[id] - Update a rubric
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const { id } = await params;
    const existingRubric = await prisma.rubric.findFirst({
      where: { id: id, createdById: session.userId },
      include: { questions: { select: { id: true } } },
    });
    if (!existingRubric) {
      return NextResponse.json(
        { error: 'Rubric not found or access denied' },
        { status: 404 }
      );
    }

    const body = await request.json();
    const validatedData = updateRubricSchema.parse(body);
    if (validatedData.examId) {
      const exam = await prisma.exam.findFirst({
        where: { id: validatedData.examId, createdById: session.userId },
        select: { id: true },
      });
      if (!exam) {
        return NextResponse.json({ error: 'Exam not found or access denied' }, { status: 404 });
      }
    }

    const questions = validatedData.questions;
    const totalMarks = questions
      ? questions.reduce((acc, q) => acc + q.maxScore, 0)
      : undefined;
    const targetExamId =
      validatedData.examId !== undefined ? validatedData.examId : existingRubric.examId;

    // One atomic transaction: question replacement (or versioning),
    // deactivation of the exam's previous active rubric, and this
    // rubric's update/activation either all commit or none do.
    const updatedRubric = await prisma.$transaction(async (tx) => {
      // Graded rubric questions are FK-referenced by QuestionResult
      // rows and cannot be deleted. Version instead: the graded
      // rubric is detached as a previous version and a fresh rubric
      // with the edited questions takes its place.
      let gradedCount = 0;
      if (questions && existingRubric.questions.length > 0) {
        gradedCount = await tx.questionResult.count({
          where: {
            rubricQuestionId: { in: existingRubric.questions.map((q) => q.id) },
          },
        });
      }

      if (targetExamId) {
        await tx.rubric.updateMany({
          where: {
            examId: targetExamId, isActive: true, id: { not: id },
            createdById: session.userId,
          },
          data: { isActive: false },
        });
      }

      if (questions && gradedCount > 0) {
        await tx.rubric.update({
          where: { id },
          data: {
            examId: null,
            isActive: false,
            isTemplate: false,
            title: `${existingRubric.title} (previous version)`.slice(0, 200),
          },
          select: { id: true },
        });
        return tx.rubric.create({
          data: {
            title: validatedData.title ?? existingRubric.title,
            description:
              validatedData.description !== undefined
                ? validatedData.description
                : existingRubric.description,
            totalMarks: totalMarks ?? existingRubric.totalMarks,
            isTemplate: validatedData.isTemplate ?? existingRubric.isTemplate,
            isActive: Boolean(targetExamId),
            examId: targetExamId,
            createdById: session.userId!,
            questions: {
              create: questions.map((q, index) => ({
                questionId: q.questionId || `Q${index + 1}`,
                question: q.question,
                maxScore: q.maxScore,
                points: {
                  create: (q.points ?? []).map((point) => ({
                    point: point.point,
                    weight: point.weight,
                    maxScore: point.maxScore,
                  })),
                },
              })),
            },
          },
          include: {
            questions: { include: { points: true }, orderBy: { questionId: 'asc' } },
          },
        });
      }

      if (questions) {
        await tx.rubricPoint.deleteMany({
          where: { question: { rubricId: id } },
        });
        await tx.rubricQuestion.deleteMany({ where: { rubricId: id } });
        for (const [index, question] of questions.entries()) {
          const createdQuestion = await tx.rubricQuestion.create({
            data: {
              questionId: question.questionId || `Q${index + 1}`,
              question: question.question,
              maxScore: question.maxScore,
              rubricId: id,
            },
          });
          if (question.points && question.points.length > 0) {
            await tx.rubricPoint.createMany({
              data: question.points.map((point) => ({
                point: point.point,
                weight: point.weight,
                maxScore: point.maxScore,
                questionId: createdQuestion.id,
              })),
            });
          }
        }
      }

      return tx.rubric.update({
        where: { id: id },
        data: {
          title: validatedData.title,
          description: validatedData.description,
          isTemplate: validatedData.isTemplate,
          ...(totalMarks !== undefined ? { totalMarks } : {}),
          ...(validatedData.examId !== undefined
            ? { isActive: Boolean(validatedData.examId) }
            : {}),
          ...(validatedData.examId !== undefined && {
            exam: validatedData.examId
              ? { connect: { id: validatedData.examId } }
              : { disconnect: true },
          }),
        },
        include: {
          questions: { include: { points: true }, orderBy: { questionId: 'asc' } },
        },
      });
    });

    return NextResponse.json(updatedRubric);
  } catch (error) {
    console.warn('[rubrics] updating rubric failed', { error: error instanceof Error ? error.name : 'unknown' });
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Validation failed' }, { status: 400 });
    }
    const code = (error as { code?: unknown })?.code;
    if (code === 'P2003' || code === 'P2014') {
      return NextResponse.json(
        { error: 'This rubric has graded results and cannot be edited that way. Duplicate it to make changes.' },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: 'Failed to update rubric' },
      { status: 500 }
    );
  }
}

// DELETE /api/rubrics/[id] - Delete a rubric
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const { id } = await params;
    // Check if rubric exists and belongs to user
    const existingRubric = await prisma.rubric.findFirst({
      where: {
        id: id,
        createdById: session.userId,
      },
    });

    if (!existingRubric) {
      return NextResponse.json(
        { error: 'Rubric not found or access denied' },
        { status: 404 }
      );
    }

    // Don't allow deletion if rubric is linked to an exam
    if (existingRubric.examId) {
      return NextResponse.json(
        { error: 'Cannot delete rubric that is linked to an exam' },
        { status: 400 }
      );
    }

    // Delete rubric (cascade handles questions/points; graded
    // questions are FK-protected and refuse gracefully).
    try {
      await prisma.rubric.delete({ where: { id: id } });
    } catch (error) {
      const code = (error as { code?: unknown })?.code;
      if (code === 'P2003' || code === 'P2014') {
        return NextResponse.json(
          { error: 'This rubric has graded results and cannot be deleted' },
          { status: 409 },
        );
      }
      throw error;
    }

    return NextResponse.json({
      message: 'Rubric deleted successfully',
    });
  } catch (error) {
    console.warn('[rubrics] deleting rubric failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json(
      { error: 'Failed to delete rubric' },
      { status: 500 }
    );
  }
}
