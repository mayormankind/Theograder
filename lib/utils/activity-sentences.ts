// Turns raw activity-log rows into plain sentences a lecturer can read at
// a glance. The log stores machine values (action "SCRIPT_UPLOADED",
// resource "SCRIPT"), so the dashboard must never render those directly:
// every event becomes one sentence saying what happened, to which exam or
// script, and what (if anything) needs the lecturer next.

export interface ActivityItem {
  action: string;
  /** Exam title, when it could be resolved from the log row. */
  examTitle?: string | null;
  /** Matric number of the script, when known. */
  scriptLabel?: string | null;
  /** Number of scripts in an upload batch, when logged. */
  count?: number | null;
  totalScore?: number | null;
  maxScore?: number | null;
  /** Result status after the event: PENDING, REVIEWED, APPROVED, REJECTED. */
  resultStatus?: string | null;
  previousScore?: number | null;
  newScore?: number | null;
  /** New matric number after a correction. */
  newMatric?: string | null;
}

export type ActivityTone = "neutral" | "done" | "attention";

export interface ActivityDescription {
  /** One plain sentence: what happened. */
  sentence: string;
  /** Optional second line: the result, or what still needs doing. */
  detail?: string;
  tone: ActivityTone;
  /** Dashboard page the next step lives on, when there is one. */
  page?: "exams" | "scripts" | "upload" | "rubrics" | "results" | "settings";
  /** Label for the next-step link, e.g. "Review it". */
  actionLabel?: string;
}

function examName(item: ActivityItem): string {
  return item.examTitle?.trim() ? item.examTitle.trim() : "an exam";
}

function scriptName(item: ActivityItem): string {
  return item.scriptLabel?.trim()
    ? `the script for ${item.scriptLabel.trim()}`
    : "a script";
}

function formatScore(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function describeActivity(item: ActivityItem): ActivityDescription {
  const exam = examName(item);
  const script = scriptName(item);

  switch (item.action) {
    case "UPLOAD":
    case "SCRIPT_UPLOADED": {
      const count = item.count && item.count > 0 ? item.count : 1;
      return {
        sentence:
          count === 1
            ? `You uploaded a script for ${exam}.`
            : `You uploaded ${count} scripts for ${exam}.`,
        detail: "They are ready to grade when you are.",
        tone: "neutral",
        page: "scripts",
        actionLabel: "View scripts",
      };
    }

    case "GRADING_STARTED":
      return {
        sentence: `Grading started on ${script} in ${exam}.`,
        detail: "TheoGrader is reading the handwriting and marking against your scheme.",
        tone: "neutral",
        page: "scripts",
        actionLabel: "View scripts",
      };

    case "GRADING_COMPLETED": {
      const score =
        item.totalScore != null && item.maxScore != null && item.maxScore > 0
          ? ` It scored ${formatScore(item.totalScore)} of ${formatScore(item.maxScore)}.`
          : "";
      const waiting = item.resultStatus === "PENDING";
      return {
        sentence: `Grading finished for ${script} in ${exam}.${score}`,
        detail: waiting
          ? "It is waiting for your review before the mark is final."
          : "The result is saved on the scripts page.",
        tone: waiting ? "attention" : "done",
        page: "scripts",
        actionLabel: waiting ? "Review it" : "View result",
      };
    }

    case "EXAM_CREATED":
      return {
        sentence: `You created the exam ${exam}.`,
        detail: "Add a marking scheme, then upload scripts to start grading.",
        tone: "neutral",
        page: "exams",
        actionLabel: "Open exam",
      };

    case "EXAM_UPDATED":
      return {
        sentence: `You updated the exam ${exam}.`,
        tone: "neutral",
        page: "exams",
        actionLabel: "Open exam",
      };

    case "EXAM_DELETED":
      return {
        sentence: `You deleted the exam ${exam}.`,
        tone: "neutral",
      };

    case "RUBRIC_CREATED":
      return {
        sentence: `You added a marking scheme for ${exam}.`,
        detail: "Scripts for this exam can now be graded against it.",
        tone: "done",
        page: "rubrics",
        actionLabel: "View scheme",
      };

    case "RUBRIC_EXTRACTED":
      return {
        sentence: `TheoGrader read a marking scheme for ${exam}.`,
        detail: "Check the questions and marks look right before grading.",
        tone: "attention",
        page: "rubrics",
        actionLabel: "Check scheme",
      };

    case "RESULT_OVERRIDDEN": {
      const change =
        item.previousScore != null && item.newScore != null
          ? ` from ${formatScore(item.previousScore)} to ${formatScore(item.newScore)}`
          : "";
      return {
        sentence: `You changed a mark for ${script} in ${exam}${change}.`,
        detail: "Your mark replaces the one TheoGrader proposed.",
        tone: "neutral",
        page: "scripts",
        actionLabel: "View result",
      };
    }

    case "REVIEWED": {
      if (item.resultStatus === "APPROVED") {
        return {
          sentence: `You approved the result for ${script} in ${exam}.`,
          detail: "That mark is final.",
          tone: "done",
          page: "scripts",
          actionLabel: "View result",
        };
      }
      if (item.resultStatus === "REJECTED") {
        return {
          sentence: `You rejected the result for ${script} in ${exam}.`,
          detail: "It will not count until it is graded or reviewed again.",
          tone: "attention",
          page: "scripts",
          actionLabel: "View result",
        };
      }
      return {
        sentence: `You reviewed the result for ${script} in ${exam}.`,
        tone: "done",
        page: "scripts",
        actionLabel: "View result",
      };
    }

    case "UPDATE":
      return {
        sentence: item.newMatric?.trim()
          ? `You corrected a matric number to ${item.newMatric.trim()}.`
          : "You corrected a matric number on a script.",
        detail: "The script now carries the right student identity.",
        tone: "neutral",
        page: "scripts",
        actionLabel: "View scripts",
      };

    case "SETTINGS_UPDATED":
      return {
        sentence: "You updated your settings.",
        tone: "neutral",
        page: "settings",
        actionLabel: "Open settings",
      };

    case "PASSWORD_RESET":
      return { sentence: "You reset your password.", tone: "neutral" };

    case "PASSWORD_RESET_REQUESTED":
      return {
        sentence: "A password reset link was sent to your email.",
        tone: "neutral",
      };

    case "USER_SIGNUP":
      return {
        sentence: "You created your TheoGrader account.",
        detail: "Create an exam to start grading scripts.",
        tone: "neutral",
        page: "exams",
        actionLabel: "Create an exam",
      };

    default:
      // Unknown action: say something human, never the raw log values.
      return {
        sentence: "Something changed on your marking desk.",
        tone: "neutral",
      };
  }
}

/** "just now", "5 minutes ago", "yesterday", or a short date. */
export function relativeTime(isoDate: string, now: Date = new Date()): string {
  const then = new Date(isoDate);
  if (Number.isNaN(then.getTime())) return "";
  const seconds = Math.floor((now.getTime() - then.getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return then.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: then.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
}
