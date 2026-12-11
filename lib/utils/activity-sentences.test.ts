import { describe, expect, test } from "bun:test";
import { describeActivity, relativeTime } from "./activity-sentences";

describe("describeActivity", () => {
  test("upload batch reads as a sentence with count and exam", () => {
    const d = describeActivity({ action: "UPLOAD", examTitle: "IFS 207", count: 5 });
    expect(d.sentence).toBe("You uploaded 5 scripts for IFS 207.");
    expect(d.page).toBe("scripts");
  });

  test("single upload does not invent a count", () => {
    const d = describeActivity({ action: "SCRIPT_UPLOADED", examTitle: "IFS 207", count: 1 });
    expect(d.sentence).toBe("You uploaded a script for IFS 207.");
  });

  test("grading finished carries score and review next step", () => {
    const d = describeActivity({
      action: "GRADING_COMPLETED",
      examTitle: "IFS 207",
      scriptLabel: "JF512419315",
      totalScore: 40.59,
      maxScore: 60,
      resultStatus: "PENDING",
    });
    expect(d.sentence).toContain("JF512419315");
    expect(d.sentence).toContain("40.6 of 60");
    expect(d.detail).toContain("waiting for your review");
    expect(d.tone).toBe("attention");
    expect(d.actionLabel).toBe("Review it");
  });

  test("exam created uses the exam name, never the raw resource", () => {
    const d = describeActivity({ action: "EXAM_CREATED", examTitle: "IFS 207" });
    expect(d.sentence).toBe("You created the exam IFS 207.");
    expect(d.sentence).not.toContain("EXAM");
  });

  test("mark change shows before and after", () => {
    const d = describeActivity({
      action: "RESULT_OVERRIDDEN",
      examTitle: "IFS 207",
      scriptLabel: "JF512419315",
      previousScore: 12,
      newScore: 14,
    });
    expect(d.sentence).toContain("from 12 to 14");
  });

  test("unknown actions never leak log values", () => {
    const d = describeActivity({ action: "SOME_FUTURE_ACTION" });
    expect(d.sentence).not.toContain("SOME_FUTURE_ACTION");
    expect(d.sentence).not.toContain(":");
  });

  test("missing names fall back to plain words", () => {
    const d = describeActivity({ action: "GRADING_COMPLETED" });
    expect(d.sentence).toBe("Grading finished for a script in an exam.");
  });
});

describe("relativeTime", () => {
  const now = new Date("2026-12-11T20:30:00Z");
  test("recent times read naturally", () => {
    expect(relativeTime("2026-12-11T20:29:30Z", now)).toBe("just now");
    expect(relativeTime("2026-12-11T20:25:00Z", now)).toBe("5 minutes ago");
    expect(relativeTime("2026-12-11T17:30:00Z", now)).toBe("3 hours ago");
    expect(relativeTime("2026-12-10T20:30:00Z", now)).toBe("yesterday");
    expect(relativeTime("2026-12-08T20:30:00Z", now)).toBe("3 days ago");
  });
});
