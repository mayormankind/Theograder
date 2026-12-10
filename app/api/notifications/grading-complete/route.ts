import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { prisma } from '@/lib/prisma';
import { notificationService } from '@/lib/services/notification-service';

export async function POST(request: NextRequest) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    const { examId, total, successful, failed, flagged } = await request.json();

    const exam = await prisma.exam.findFirst({
      where: { id: examId },
    });

    if (!exam) {
      return NextResponse.json({ error: 'Exam not found' }, { status: 404 });
    }

    // Ownership check: only the exam owner may mint a notification naming it.
    if (exam.createdById !== session.userId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Link to the first flagged script when one exists; the Results page
    // honours ?scriptId=… and ignores ?examId=…. With nothing flagged there
    // is no single script to deep-link to, so link to the Results list.
    const firstScriptId = Array.isArray(flagged) && flagged.length > 0
      ? flagged[0]?.scriptId
      : undefined;
    const link = typeof firstScriptId === 'string' && firstScriptId.length > 0
      ? `/dashboard/results?scriptId=${firstScriptId}`
      : '/dashboard/results';

    await notificationService.notify({
      userId: session.userId!,
      type: "GRADING_COMPLETE",
      title: 'Batch Grading Complete',
      message: `Batch grading for ${exam.title} finished. Processed: ${total}, Succeeded: ${successful}, Failed: ${failed}. Flagged scripts: ${flagged ? flagged.length : 0}.`,
      link,
      metadata: {
        examId: exam.id,
        examTitle: exam.title,
        total,
        successful,
        failed,
        flagged
      }
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Notification API error:', error);
    return NextResponse.json({ error: 'Failed to process' }, { status: 500 });
  }
}

