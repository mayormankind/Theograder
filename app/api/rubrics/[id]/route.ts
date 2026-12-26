// app/api/rubrics/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { requireSameOrigin } from '@/lib/request-security';
import { rubricVisibleWhere } from '@/lib/rubric-ownership';
import { readJsonWithCap, JSON_BODY_CAPS } from '@/lib/body-cap';
import { rubricQuestionSchema, validateRubricQuestions } from '@/lib/rubric-validation';

const updateRubricSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  examId: z.string().max(64).nullable().optional(),
  isTemplate: z.boolean().optional(),
  // Optimistic concurrency is REQUIRED: clients send the version
  // they read; a stale or version-less edit is refused instead of
  // clobbering a concurrent change.
  expectedVersion: z.number().int().min(1),
  questions: z.array(rubricQuestionSchema).min(1).max(100).optional(),
}).strict();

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

    const { body, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.rubric);
    if (bodyError) return bodyError;
    const validatedData = updateRubricSchema.parse(body);
    if (validatedData.questions) {
      const rubricError = validateRubricQuestions(validatedData.questions);
      if (rubricError) {
        return NextResponse.json({ error: rubricError }, { status: 400 });
      }
    }
    if (validatedData.expectedVersion !== existingRubric.version) {
      return NextResponse.json(
        { error: 'This rubric changed since you opened it. Reload and try again.', code: 'RUBRIC_VERSION_CONFLICT' },
        { status: 409 },
      );
    }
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
      if (targetExamId) {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "exams"
          WHERE "id" = ${targetExamId} AND "createdById" = ${session.userId}
          FOR UPDATE`;
        if (locked.length !== 1) throw new Error('EXAM_NOT_FOUND');
      }
      // Lock + re-read inside the transaction and fence on version
      // so two concurrent edits cannot both apply.
      await tx.$queryRaw`
        SELECT "id" FROM "rubrics"
        WHERE "id" = ${id} AND "createdById" = ${session.userId}
        FOR UPDATE`;
      const current = await tx.rubric.findFirst({
        where: { id, createdById: session.userId },
        select: { id: true, version: true, examId: true, isActive: true },
      });
      if (!current) throw new Error('RUBRIC_NOT_FOUND');
      if (current.version !== validatedData.expectedVersion) {
        throw new Error('RUBRIC_VERSION_CONFLICT');
      }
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
        // Deactivate every other active rubric for the exam (any
        // owner); this rubric is activated below, so the exam ends
        // with exactly one active rubric.
        await tx.rubric.updateMany({
          where: { examId: targetExamId, isActive: true, id: { not: id } },
          data: { isActive: false, version: { increment: 1 } },
        });
      }

      if (questions && gradedCount > 0) {
        const detached = await tx.rubric.updateMany({
          where: {
            id, createdById: session.userId,
            version: validatedData.expectedVersion,
          },
          data: {
            examId: null,
            isActive: false,
            isTemplate: false,
            version: { increment: 1 },
            title: `${existingRubric.title} (previous version)`.slice(0, 200),
          },
        });
        if (detached.count !== 1) throw new Error('RUBRIC_VERSION_CONFLICT');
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
            version: existingRubric.version + 1,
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

      const cas = await tx.rubric.updateMany({
        where: {
          id: id, createdById: session.userId,
          version: validatedData.expectedVersion,
        },
        data: {
          title: validatedData.title,
          description: validatedData.description,
          isTemplate: validatedData.isTemplate,
          version: { increment: 1 },
          ...(totalMarks !== undefined ? { totalMarks } : {}),
          // Editing a rubric linked to an exam makes it the active
          // one; detaching deactivates it. Never zero actives.
          isActive: Boolean(targetExamId),
          ...(validatedData.examId !== undefined
            ? { examId: validatedData.examId }
            : {}),
        },
      });
      if (cas.count !== 1) throw new Error('RUBRIC_VERSION_CONFLICT');
      const updated = await tx.rubric.findFirst({
        where: { id, createdById: session.userId },
        include: {
          questions: { include: { points: true }, orderBy: { questionId: 'asc' } },
        },
      });
      if (!updated) throw new Error('RUBRIC_NOT_FOUND');
      return updated;
    });

    return NextResponse.json(updatedRubric);
  } catch (error) {
    console.warn('[rubrics] updating rubric failed', { error: error instanceof Error ? error.name : 'unknown' });
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Validation failed' }, { status: 400 });
    }
    if (error instanceof Error && error.message === 'RUBRIC_VERSION_CONFLICT') {
      return NextResponse.json(
        { error: 'This rubric changed since you opened it. Reload and try again.', code: 'RUBRIC_VERSION_CONFLICT' },
        { status: 409 },
      );
    }
    if (error instanceof Error && (error.message === 'EXAM_NOT_FOUND' || error.message === 'RUBRIC_NOT_FOUND')) {
      return NextResponse.json({ error: 'Rubric or exam not found or access denied' }, { status: 404 });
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
      const deleted = await prisma.rubric.deleteMany({
        where: {
          id: id, createdById: session.userId, examId: null,
          version: existingRubric.version,
        },
      });
      if (deleted.count !== 1) {
        return NextResponse.json(
          { error: 'This rubric changed since you opened it. Reload and try again.', code: 'RUBRIC_VERSION_CONFLICT' },
          { status: 409 },
        );
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'RUBRIC_VERSION_CONFLICT') {
      return NextResponse.json(
        { error: 'This rubric changed since you opened it. Reload and try again.', code: 'RUBRIC_VERSION_CONFLICT' },
        { status: 409 },
      );
    }
    if (error instanceof Error && (error.message === 'EXAM_NOT_FOUND' || error.message === 'RUBRIC_NOT_FOUND')) {
      return NextResponse.json({ error: 'Rubric or exam not found or access denied' }, { status: 404 });
    }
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
