import { describe, expect, test } from "bun:test";
import {
  activityTimeLabel,
  describeActivity,
  groupActivity,
} from "./activity-sentences";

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
    expect(d.sentence).toContain("JFS/24/19315");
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

describe("activityTimeLabel", () => {
  const now = new Date("2026-12-11T20:30:00");
  test("relative and absolute together, never a bare date", () => {
    expect(activityTimeLabel("2026-12-11T20:29:30", now)).toStartWith("just now · 11 Dec 2026,");
    expect(activityTimeLabel("2026-12-11T20:25:00", now)).toStartWith("5 minutes ago · 11 Dec 2026,");
    expect(activityTimeLabel("2026-12-10T20:30:00", now)).toStartWith("yesterday · 10 Dec 2026,");
    expect(activityTimeLabel("2026-08-31T19:42:00", now)).toBe(
      "3 months ago · 31 Aug 2026, 7:42pm",
    );
  });
});

describe("groupActivity", () => {
  const run = (id: string, createdAt: string, extra = {}) => ({
    id,
    action: "GRADING_COMPLETED",
    createdAt,
    scriptId: "script-1",
    examId: "exam-1",
    examTitle: "IFS 207",
    scriptLabel: "JF512419315",
    totalScore: 40.59,
    maxScore: 60,
    resultStatus: "PENDING",
    ...extra,
  });
  test("identical consecutive grading runs group with honest count", () => {
    const groups = groupActivity([
      run("3", "2026-08-31T19:42:00"),
      run("2", "2026-08-31T19:40:00"),
      run("1", "2026-08-31T19:38:00"),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].count).toBe(3);
    expect(groups[0].items.map((i) => i.id)).toEqual(["3", "2", "1"]);
  });
  test("distinct events are never hidden", () => {
    const groups = groupActivity([
      run("3", "2026-08-31T19:42:00"),
      run("2", "2026-08-31T19:40:00", { totalScore: 41 }),
      run("1", "2026-08-31T19:38:00", { scriptId: "script-2" }),
      { id: "0", action: "UPDATE", createdAt: "2026-08-31T19:30:00" },
    ]);
    expect(groups).toHaveLength(4);
  });
  test("identical runs group across the window, not just consecutively", () => {
    const groups = groupActivity([
      run("3", "2026-08-31T15:05:00"),
      { id: "u", action: "UPDATE", createdAt: "2026-08-31T14:50:00" },
      run("2", "2026-08-31T14:46:00"),
      run("1", "2026-08-31T14:45:00"),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0].count).toBe(3);
    expect(groups[0].items.map((i) => i.id)).toEqual(["3", "2", "1"]);
    expect(groups[1].item.id).toBe("u");
  });
});

describe("specific destinations and correction identity", () => {
  test("review link deep-links to the script result", () => {
    const d = describeActivity({
      action: "GRADING_COMPLETED",
      scriptId: "script-1",
      scriptLabel: "JF512419315",
      examTitle: "IFS 207",
      resultStatus: "PENDING",
    });
    expect(d.page).toBe("results");
    expect(d.params).toEqual({ scriptId: "script-1" });
    expect(d.actionLabel).toBe("Review it");
  });
  test("correction names exam and old and new matric", () => {
    const d = describeActivity({
      action: "UPDATE",
      scriptId: "script-1",
      examTitle: "IFS 207",
      oldMatric: "IFS/24/0001",
      newMatric: "JF512419315",
    });
    expect(d.sentence).toContain("IFS 207");
    expect(d.sentence).toContain("from IFS/24/0001 to JFS/24/19315");
    expect(d.params).toEqual({ scriptId: "script-1" });
  });
  test("correction falls back plainly without metadata", () => {
    const d = describeActivity({ action: "UPDATE", examTitle: "IFS 207" });
    expect(d.sentence).toBe("You corrected a matric number on a script in IFS 207.");
    expect(d.page).toBe("scripts");
  });
});

describe("matric display format", () => {
  test("concatenated and slash forms display in one canonical format", () => {
    const grading = describeActivity({
      action: "GRADING_COMPLETED",
      examTitle: "Computer Networking",
      scriptLabel: "IFS12419279",
      totalScore: 34.59,
      maxScore: 60,
      resultStatus: "PENDING",
    });
    expect(grading.sentence).toContain("IFS/24/19279");
    expect(grading.sentence).not.toContain("IFS12419279");
    const correction = describeActivity({
      action: "UPDATE",
      examTitle: "Computer Networking",
      oldMatric: "IFS12419279",
      newMatric: "IFS/24/9293",
    });
    expect(correction.sentence).toContain("from IFS/24/19279 to IFS/24/9293");
  });
});
