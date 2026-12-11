// Turns raw activity-log rows into plain sentences a lecturer can read at
// a glance. The log stores machine values (action "SCRIPT_UPLOADED",
// resource "SCRIPT"), so the dashboard must never render those directly:
// every event becomes one sentence saying what happened, to which exam or
// script, and what (if anything) needs the lecturer next.

import { normalizeMatric } from "./matric";

export interface ActivityItem {
  id?: string;
  action: string;
  createdAt?: string;
  scriptId?: string | null;
  examId?: string | null;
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
  /** Matric number before a correction, when logged. */
  oldMatric?: string | null;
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
  /** Query params for a specific destination, e.g. { scriptId }. */
  params?: Record<string, string>;
}

function examName(item: ActivityItem): string {
  return item.examTitle?.trim() ? item.examTitle.trim() : "an exam";
}

/** Canonical DEPT/YY/NNNN for display only; stored values are untouched. */
export function displayMatric(value: string | null | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  return normalizeMatric(raw) ?? raw;
}

function scriptName(item: ActivityItem): string {
  const label = displayMatric(item.scriptLabel);
  return label ? `the script for ${label}` : "a script";
}

function resultDestination(item: ActivityItem): Pick<ActivityDescription, "page" | "params"> {
  // ResultsPageTwo reads ?scriptId= and opens that script's result, the
  // same route grading notifications already link to.
  return item.scriptId
    ? { page: "results", params: { scriptId: item.scriptId } }
    : { page: "scripts" };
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
        ...resultDestination(item),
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
        params: item.examId ? { examId: item.examId } : undefined,
        actionLabel: "View scheme",
      };

    case "RUBRIC_EXTRACTED":
      return {
        sentence: `TheoGrader read a marking scheme for ${exam}.`,
        detail: "Check the questions and marks look right before grading.",
        tone: "attention",
        page: "rubrics",
        params: item.examId ? { examId: item.examId } : undefined,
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
        ...resultDestination(item),
        actionLabel: "View result",
      };
    }

    case "REVIEWED": {
      if (item.resultStatus === "APPROVED") {
        return {
          sentence: `You approved the result for ${script} in ${exam}.`,
          detail: "That mark is final.",
          tone: "done",
          ...resultDestination(item),
          actionLabel: "View result",
        };
      }
      if (item.resultStatus === "REJECTED") {
        return {
          sentence: `You rejected the result for ${script} in ${exam}.`,
          detail: "It will not count until it is graded or reviewed again.",
          tone: "attention",
          ...resultDestination(item),
          actionLabel: "View result",
        };
      }
      return {
        sentence: `You reviewed the result for ${script} in ${exam}.`,
        tone: "done",
        ...resultDestination(item),
        actionLabel: "View result",
      };
    }

    case "UPDATE": {
      const oldMatric = displayMatric(item.oldMatric);
      const newMatric = displayMatric(item.newMatric) || displayMatric(item.scriptLabel);
      const where = item.examTitle?.trim() ? ` in ${exam}` : "";
      const sentence =
        oldMatric && newMatric && oldMatric !== newMatric
          ? `You corrected the matric number on a script${where} from ${oldMatric} to ${newMatric}.`
          : newMatric
            ? `You corrected the matric number for ${newMatric}${where}.`
            : `You corrected a matric number on a script${where}.`;
      return {
        sentence,
        detail: "The script now carries the right student identity.",
        tone: "neutral",
        ...resultDestination(item),
        actionLabel: item.scriptId ? "View result" : "View scripts",
      };
    }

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

export interface ActivityGroup<T extends ActivityItem = ActivityItem> {
  /** Newest row in the group; drives the sentence, icon and link. */
  item: T;
  /** Every row in the group, newest first. */
  items: T[];
  count: number;
}

/**
 * Collapse identical grading-finished rows for the same script into one
 * honest group ("graded 3 times", every run time listed) instead of
 * repeating the same sentence. Grouping spans the whole activity window,
 * not just consecutive rows: an unrelated event between two identical
 * runs does not split them. Only rows with the same script, exam, score
 * and status group together, so distinct events are never hidden: a
 * different script, score or status starts a new row. Groups keep the
 * position of their newest row; rows inside stay newest first.
 */
export function groupActivity<T extends ActivityItem>(items: T[]): ActivityGroup<T>[] {
  const groups: ActivityGroup<T>[] = [];
  const byKey = new Map<string, ActivityGroup<T>>();
  const keyOf = (item: T) =>
    item.action === "GRADING_COMPLETED"
      ? [
          item.action,
          item.scriptId ?? item.scriptLabel ?? "",
          item.examId ?? item.examTitle ?? "",
          item.totalScore ?? "",
          item.maxScore ?? "",
          item.resultStatus ?? "",
        ].join("|")
      : null;
  for (const item of items) {
    const key = keyOf(item);
    const existing = key ? byKey.get(key) : undefined;
    if (key && existing) {
      existing.items.push(item);
      existing.count = existing.items.length;
    } else {
      const group: ActivityGroup<T> = { item, items: [item], count: 1 };
      groups.push(group);
      if (key) byKey.set(key, group);
    }
  }
  return groups;
}

function absoluteTime(then: Date): string {
  const date = then.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const time = then
    .toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true })
    .replace(/\s/g, "")
    .toLowerCase();
  return `${date}, ${time}`;
}

/**
 * Relative and absolute together, so old rows are never a bare "31 Aug":
 * "just now · 11 Dec 2026, 8:35pm", "3 months ago · 31 Aug 2026, 7:42pm".
 */
export function activityTimeLabel(isoDate: string, now: Date = new Date()): string {
  const then = new Date(isoDate);
  if (Number.isNaN(then.getTime())) return "";
  const seconds = Math.floor((now.getTime() - then.getTime()) / 1000);
  let relative: string;
  if (seconds < 60) relative = "just now";
  else if (seconds < 3600) {
    const minutes = Math.floor(seconds / 60);
    relative = minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
  } else if (seconds < 86400) {
    const hours = Math.floor(seconds / 3600);
    relative = hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  } else {
    const days = Math.floor(seconds / 86400);
    if (days === 1) relative = "yesterday";
    else if (days < 7) relative = `${days} days ago`;
    else if (days < 30) {
      const weeks = Math.floor(days / 7);
      relative = weeks === 1 ? "1 week ago" : `${weeks} weeks ago`;
    } else if (days < 365) {
      const months = Math.max(1, Math.round(days / 30.44));
      relative = months === 1 ? "1 month ago" : `${months} months ago`;
    } else {
      const years = Math.max(1, Math.round(days / 365.25));
      relative = years === 1 ? "1 year ago" : `${years} years ago`;
    }
  }
  return `${relative} · ${absoluteTime(then)}`;
}

/** Backwards-compatible alias: now always includes the absolute date. */
export function relativeTime(isoDate: string, now: Date = new Date()): string {
  return activityTimeLabel(isoDate, now);
}
