import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { parseExamInstruction } from '@/lib/utils/instruction-parser';
import { withMissingColumnFallback } from '@/lib/db-compat';

const updateExamSchema = z.object({
  title: z.string().min(1, 'Title is required').optional(),
  description: z.string().optional(),
  courseCode: z.string().optional(),
  courseName: z.string().optional(),
  totalMarks: z.number().min(1, 'Total marks must be greater than 0').optional(),
  duration: z.number().optional(),
  examDate: z.string().optional().transform(val => val ? new Date(val) : undefined),
  status: z.enum(['DRAFT', 'ACTIVE', 'COMPLETED', 'ARCHIVED']).optional(),
  examInstructions: z.string().optional(),
  selectionStrategy: z.enum(['BEST_SCORE', 'FIRST_N']).optional(),
});

// GET /api/exams/[id] - Get a single exam
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    
    const { id } = await params;

    // Prisma selects every Exam column unless told otherwise, including
    // selectionMaxScore, which does not exist on the live DB until migration
    // 20261210161858 is applied. Retry without it so the exam detail loads
    // instead of 500ing. The fallback fills it back in as null (its
    // legitimate "not derived yet" value) so both branches return the same
    // shape. Remove the fallback once the migration is deployed.
    const exam = await withMissingColumnFallback(
      () =>
        prisma.exam.findFirst({
          where: {
            id: id,
            createdById: session.userId,
          },
          include: {
            createdBy: {
              select: {
                id: true,
                name: true,
                email: true,
              },
            },
            rubrics: {
              include: {
                questions: {
                  include: {
                    points: true,
                  },
                },
              },
            },
            _count: {
              select: {
                scripts: true,
              },
            },
            scripts: {
              where: {
                status: 'GRADED',
              },
              select: {
                id: true,
              },
            },
          },
        }),
      async () => {
        const row = await prisma.exam.findFirst({
          where: {
            id: id,
            createdById: session.userId,
          },
          omit: { selectionMaxScore: true },
          include: {
            createdBy: {
              select: {
                id: true,
                name: true,
                email: true,
              },
            },
            rubrics: {
              include: {
                questions: {
                  include: {
                    points: true,
                  },
                },
              },
            },
            _count: {
              select: {
                scripts: true,
              },
            },
            scripts: {
              where: {
                status: 'GRADED',
              },
              select: {
                id: true,
              },
            },
          },
        });
        if (!row) return row;
        return { ...row, selectionMaxScore: null };
      },
      "exams.selectionMaxScore",
    );

    if (!exam) {
      return NextResponse.json(
        { error: 'Exam not found' },
        { status: 404 }
      );
    }

    const mappedExam = {
      ...exam,
      _count: {
        scripts: exam._count?.scripts || 0,
        graded: exam.scripts?.length || 0,
      },
      scripts: undefined, // Keep HTTP response payload lightweight
    };

    return NextResponse.json(mappedExam);
  } catch (error) {
    console.error('Error fetching exam:', error);
    return NextResponse.json(
      { error: 'Failed to fetch exam' },
      { status: 500 }
    );
  }
}

// PATCH /api/exams/[id] - Update an exam (full or partial)
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    
    const { id } = await params;

    // Check if exam exists and belongs to user. Same missing-column
    // fallback as GET above: selectionMaxScore does not exist on the live
    // DB until migration 20261210161858 is applied.
    const existingExam = await withMissingColumnFallback(
      () =>
        prisma.exam.findFirst({
          where: {
            id: id,
            createdById: session.userId,
          },
        }),
      async () => {
        const row = await prisma.exam.findFirst({
          where: {
            id: id,
            createdById: session.userId,
          },
          omit: { selectionMaxScore: true },
        });
        if (!row) return row;
        return { ...row, selectionMaxScore: null };
      },
      "exams.selectionMaxScore",
    );

    if (!existingExam) {
      return NextResponse.json(
        { error: 'Exam not found' },
        { status: 404 }
      );
    }

    const body = await request.json();
    const validatedData = updateExamSchema.parse(body);

    const { examInstructions, selectionStrategy, ...rest } = validatedData;

    // Parse instruction if provided
    const parsedInstruction = examInstructions 
      ? parseExamInstruction(examInstructions)
      : null;

    // The update reads the updated row back, so it also fails on the
    // unmigrated live DB. Retry without the missing column.
    const updatedExam = await withMissingColumnFallback(
      () =>
        prisma.exam.update({
          where: { id: id },
          data: {
            ...rest,
            ...(examInstructions !== undefined && { examInstructions: examInstructions || null }),
            ...(parsedInstruction !== null && { parsedInstruction: JSON.parse(JSON.stringify(parsedInstruction)) }),
            ...(selectionStrategy !== undefined && { selectionStrategy }),
          },
          include: {
            createdBy: {
              select: {
                id: true,
                name: true,
                email: true,
              },
            },
          },
        }),
      async () => {
        const row = await prisma.exam.update({
          where: { id: id },
          data: {
            ...rest,
            ...(examInstructions !== undefined && { examInstructions: examInstructions || null }),
            ...(parsedInstruction !== null && { parsedInstruction: JSON.parse(JSON.stringify(parsedInstruction)) }),
            ...(selectionStrategy !== undefined && { selectionStrategy }),
          },
          omit: { selectionMaxScore: true },
          include: {
            createdBy: {
              select: {
                id: true,
                name: true,
                email: true,
              },
            },
          },
        });
        return { ...row, selectionMaxScore: null };
      },
      "exams.selectionMaxScore",
    );

    return NextResponse.json(updatedExam);
  } catch (error) {
    console.error('Error updating exam:', error);
    
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Validation failed', details: error.issues },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: 'Failed to update exam' },
      { status: 500 }
    );
  }
}

// DELETE /api/exams/[id] - Delete an exam
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    
    const { id } = await params;

    // Check if exam exists and belongs to user. Same missing-column
    // fallback as GET above: selectionMaxScore does not exist on the live
    // DB until migration 20261210161858 is applied.
    const existingExam = await withMissingColumnFallback(
      () =>
        prisma.exam.findFirst({
          where: {
            id: id,
            createdById: session.userId,
          },
        }),
      async () => {
        const row = await prisma.exam.findFirst({
          where: {
            id: id,
            createdById: session.userId,
          },
          omit: { selectionMaxScore: true },
        });
        if (!row) return row;
        return { ...row, selectionMaxScore: null };
      },
      "exams.selectionMaxScore",
    );

    if (!existingExam) {
      return NextResponse.json(
        { error: 'Exam not found' },
        { status: 404 }
      );
    }

    // Hard delete the exam. The delete reads the deleted row back, so it
    // also fails on the unmigrated live DB; retry without the column.
    // The returned row is unused.
    await withMissingColumnFallback(
      () =>
        prisma.exam.delete({
          where: { id: id },
        }),
      () =>
        prisma.exam.delete({
          where: { id: id },
          omit: { selectionMaxScore: true },
        }),
      "exams.selectionMaxScore",
    );

    return NextResponse.json({
      message: 'Exam deleted successfully',
    });
  } catch (error) {
    console.error('Error deleting exam:', error);
    return NextResponse.json(
      { error: 'Failed to delete exam' },
      { status: 500 }
    );
  }
}
