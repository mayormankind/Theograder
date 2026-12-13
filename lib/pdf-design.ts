import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

/**
 * Shared TheoGrader PDF design system ("the marking desk").
 *
 * Used by the browser exports (lib/pdf-report.ts) and the server export
 * route (app/api/results/route.ts) so the individual report and the
 * overall summary look like one product: deep green-black header with
 * the TheoGrader logo, cream paper, teal ink, amber only for
 * needs-review flags. Answer first: score tiles up top, one focused
 * table, detail after. Print safe: light page, no full-bleed dark
 * backgrounds beyond the header band.
 */

export interface PdfQuestion {
  questionId?: string;
  questionNumber?: string | number;
  partLabel?: string;
  label?: string;
  score: number;
  maxScore: number;
  similarityScore?: number;
  confidence?: number;
  answer?: string;
  studentAnswer?: string;
  countedInTotal?: boolean;
  excludedReason?: string | null;
  needsReview?: boolean;
  reviewReason?: string | null;
  overridden?: boolean;
  originalScore?: number | null;
  feedback?: string | null;
  matchedConcepts?: string[];
  partialConcepts?: string[];
  missingConcepts?: string[];
}

export interface IndividualPdfData {
  totalScore?: number;
  maxScore?: number;
  overallConfidence?: number;
  confidence?: number;
  gradedAt?: string | Date;
  status?: string;
  studentName?: string;
  studentId?: string;
  examTitle?: string;
  courseCode?: string;
  courseName?: string;
  script?: { studentName?: string | null; studentId?: string | null };
  exam?: {
    title?: string | null;
    courseCode?: string | null;
    courseName?: string | null;
  };
  questions?: PdfQuestion[];
}

export interface OverallPdfRow {
  studentId?: string | null;
  studentName?: string | null;
  examTitle?: string | null;
  courseCode?: string | null;
  courseName?: string | null;
  totalScore?: number | null;
  maxScore?: number | null;
  confidence?: number | null;
  status?: string | null;
  needsReviewCount?: number;
  countedCount?: number;
  questionCount?: number;
}

export interface OverallPdfMeta {
  title?: string;
  subtitle?: string;
  generatedAt?: Date;
}

type RGB = [number, number, number];

const INK: RGB = [16, 35, 29]; // green-black ink
const DEEP: RGB = [12, 23, 20]; // header band
const TEAL: RGB = [15, 118, 110];
const TEAL_BRIGHT: RGB = [69, 196, 176];
const CREAM: RGB = [247, 243, 232];
const PAPER: RGB = [255, 253, 247];
const SAGE: RGB = [94, 113, 102];
const LINE: RGB = [216, 222, 210];
const AMBER: RGB = [180, 120, 20];
const AMBER_BG: RGB = [253, 243, 220];
const RED: RGB = [185, 60, 50];

const MARGIN = 14;

interface DocInternals {
  lastAutoTable?: { finalY: number };
  internal: jsPDF["internal"] & { getNumberOfPages(): number };
}

const fmt = (n: number) =>
  Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");

/** Confidence/similarity arrive as 0-1 from the API and 0-100 from the UI. */
const asPct = (v: number | undefined | null): number | null => {
  if (v === undefined || v === null || !Number.isFinite(v)) return null;
  return Math.round(v <= 1 ? v * 100 : v);
};

const gradeFor = (pct: number) =>
  pct >= 70 ? "A" : pct >= 60 ? "B" : pct >= 50 ? "C" : pct >= 45 ? "D" : "F";

const questionLabel = (q: PdfQuestion, i: number) => {
  if (q.label) return q.label.startsWith("Q") ? q.label : `Q${q.label}`;
  if (q.questionNumber !== undefined && q.questionNumber !== "")
    return `Q${q.questionNumber}${q.partLabel ? `(${q.partLabel})` : ""}`;
  if (q.questionId) return q.questionId.startsWith("Q") ? q.questionId : `Q${q.questionId}`;
  return `Q${i + 1}`;
};

function pageBase(doc: jsPDF) {
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  doc.setFillColor(...PAPER);
  doc.rect(0, 0, w, h, "F");
  return { w, h };
}

function header(
  doc: jsPDF,
  opts: { reportLabel: string; title: string; subtitle: string; logoDataUrl?: string | null },
) {
  const { w } = pageBase(doc);
  doc.setFillColor(...DEEP);
  doc.rect(0, 0, w, 36, "F");
  doc.setFillColor(...TEAL_BRIGHT);
  doc.rect(0, 36, w, 1.2, "F");

  // Logo in a cream rounded tile so the blue shield sits on-palette.
  doc.setFillColor(...CREAM);
  doc.roundedRect(MARGIN, 6, 24, 24, 3, 3, "F");
  if (opts.logoDataUrl) {
    try {
      doc.addImage(opts.logoDataUrl, "PNG", MARGIN + 1.5, 7.5, 21, 21);
    } catch {
      // Logo is decoration; never fail an export over it.
    }
  }

  const textX = MARGIN + 30;
  doc.setTextColor(...CREAM);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.text("Theo", textX, 14);
  const theoW = doc.getTextWidth("Theo");
  doc.setTextColor(...TEAL_BRIGHT);
  doc.text("Grader", textX + theoW, 14);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(205, 216, 205);
  doc.text(opts.reportLabel.toUpperCase(), textX, 20);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(255, 255, 255);
  const titleLines = doc.splitTextToSize(opts.title, w - textX - MARGIN);
  doc.text(titleLines.slice(0, 1), textX, 28);

  // Subtitle sits under the band on cream.
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...SAGE);
  const subLines = doc.splitTextToSize(opts.subtitle, w - MARGIN * 2);
  doc.text(subLines.slice(0, 2), MARGIN, 45);
  return 45 + Math.min(subLines.length, 2) * 4.5 + 2;
}

function statTiles(
  doc: jsPDF,
  y: number,
  tiles: { label: string; value: string; note?: string; accent?: RGB }[],
) {
  const w = doc.internal.pageSize.getWidth();
  const gap = 3;
  const tileW = (w - MARGIN * 2 - gap * (tiles.length - 1)) / tiles.length;
  const tileH = 20;
  tiles.forEach((tile, i) => {
    const x = MARGIN + i * (tileW + gap);
    doc.setFillColor(...CREAM);
    doc.roundedRect(x, y, tileW, tileH, 2, 2, "F");
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.25);
    doc.roundedRect(x, y, tileW, tileH, 2, 2, "D");
    doc.setFillColor(...(tile.accent ?? TEAL));
    doc.rect(x, y + 3, 1.4, tileH - 6, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(...SAGE);
    doc.text(tile.label.toUpperCase(), x + 4.5, y + 6);
    doc.setFontSize(13.5);
    doc.setTextColor(...INK);
    doc.text(tile.value, x + 4.5, y + 13.5);
    if (tile.note) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(...SAGE);
      doc.text(doc.splitTextToSize(tile.note, tileW - 7).slice(0, 1), x + 4.5, y + 17.8);
    }
  });
  return y + tileH + 6;
}

function sectionTitle(doc: jsPDF, y: number, text: string) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...INK);
  doc.text(text, MARGIN, y);
  doc.setDrawColor(...TEAL_BRIGHT);
  doc.setLineWidth(0.7);
  doc.line(MARGIN, y + 2, MARGIN + 16, y + 2);
  return y + 7;
}

function footers(doc: jsPDF, generatedAt: Date) {
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  const pages = (doc as unknown as DocInternals).internal.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.3);
    doc.line(MARGIN, h - 13, w - MARGIN, h - 13);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...SAGE);
    doc.text(
      `TheoGrader · AI-assisted grading, lecturer has the final say · Generated ${generatedAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`,
      MARGIN,
      h - 9,
    );
    doc.text(`Page ${p} of ${pages}`, w - MARGIN, h - 9, { align: "right" });
  }
}

const tableStyles = {
  theme: "plain" as const,
  headStyles: {
    fillColor: DEEP,
    textColor: CREAM,
    fontStyle: "bold" as const,
    fontSize: 8.5,
    cellPadding: 3,
  },
  bodyStyles: { fontSize: 9, textColor: INK, cellPadding: 3 },
  alternateRowStyles: { fillColor: CREAM },
  styles: { lineColor: LINE, lineWidth: 0.2, font: "helvetica" },
  margin: { left: MARGIN, right: MARGIN },
};

export function createIndividualPdf(
  data: IndividualPdfData,
  logoDataUrl?: string | null,
): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  const generatedAt = new Date();

  const questions = [...(data.questions ?? [])].sort((a, b) =>
    questionLabel(a, 0).localeCompare(questionLabel(b, 0), undefined, { numeric: true }),
  );
  const counted = questions.filter((q) => q.countedInTotal !== false);
  const notCounted = questions.filter((q) => q.countedInTotal === false);
  const flagged = questions.filter((q) => q.needsReview);

  const totalScore =
    data.totalScore ?? counted.reduce((sum, q) => sum + (q.score || 0), 0);
  const maxScore =
    data.maxScore ?? counted.reduce((sum, q) => sum + (q.maxScore || 0), 0) ?? 0;
  const pct = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;
  const confValues = questions
    .map((q) => asPct(q.confidence))
    .filter((v): v is number => v !== null);
  const avgConf =
    asPct(data.overallConfidence ?? data.confidence) ??
    (confValues.length
      ? Math.round(confValues.reduce((a, b) => a + b, 0) / confValues.length)
      : null);

  const studentId = data.script?.studentId || data.studentId || "Not extracted";
  const studentName = data.script?.studentName || data.studentName || "";
  const courseCode = data.exam?.courseCode || data.courseCode || "";
  const courseName = data.exam?.courseName || data.courseName || "";
  const examTitle = data.exam?.title || data.examTitle || "Examination";
  const gradedDate = data.gradedAt
    ? new Date(data.gradedAt).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : generatedAt.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });

  let y = header(doc, {
    reportLabel: "Individual grading report",
    title: [courseCode, courseName].filter(Boolean).join(" · ") || examTitle,
    subtitle: `${studentName ? `${studentName} · ` : ""}Matric number ${studentId} · ${examTitle} · Graded ${gradedDate}${data.status ? ` · ${data.status.replace(/_/g, " ").toLowerCase()}` : ""}`,
    logoDataUrl,
  });

  y = statTiles(doc, y, [
    {
      label: "Total score",
      value: `${fmt(totalScore)} / ${fmt(maxScore)}`,
      note: `${counted.length} answer${counted.length === 1 ? "" : "s"} counted`,
    },
    { label: "Percentage", value: `${pct}%`, note: `Grade ${gradeFor(pct)}` },
    {
      label: "Avg confidence",
      value: avgConf !== null ? `${avgConf}%` : "—",
      note: "AI grading confidence",
    },
    flagged.length
      ? {
          label: "Needs review",
          value: String(flagged.length),
          note: flagged.map((q, i) => questionLabel(q, i)).join(", "),
          accent: AMBER,
        }
      : {
          label: "Review status",
          value: "Clear",
          note: "No answers flagged",
        },
  ]);

  // Counted / not-counted breakdown in one focused table.
  y = sectionTitle(doc, y, "How the total was reached");
  const breakdownRows = questions.map((q, i) => {
    const conf = asPct(q.confidence);
    const sim = asPct(q.similarityScore);
    const status = q.needsReview
      ? "Needs review"
      : q.countedInTotal === false
        ? "Not counted"
        : "Counted";
    return [
      questionLabel(q, i),
      `${fmt(q.score)} / ${fmt(q.maxScore)}`,
      q.maxScore > 0 ? `${Math.round((q.score / q.maxScore) * 100)}%` : "—",
      conf !== null ? `${conf}%` : "—",
      sim !== null ? `${sim}%` : "—",
      status + (q.overridden ? " · corrected" : ""),
    ];
  });
  autoTable(doc, {
    ...tableStyles,
    startY: y,
    head: [["Question", "Score", "Of max", "Confidence", "Similarity", "Status"]],
    body: breakdownRows.length
      ? breakdownRows
      : [["—", "—", "—", "—", "—", "No answers graded"]],
    columnStyles: {
      0: { fontStyle: "bold" },
      1: { halign: "right" },
      2: { halign: "right" },
      3: { halign: "right" },
      4: { halign: "right" },
    },
    didParseCell: (cell) => {
      if (cell.section === "body" && cell.column.index === 5) {
        const text = String(cell.cell.raw ?? "");
        if (text.startsWith("Needs review")) {
          cell.cell.styles.textColor = AMBER;
          cell.cell.styles.fontStyle = "bold";
        } else if (text.startsWith("Not counted")) {
          cell.cell.styles.textColor = SAGE;
        } else {
          cell.cell.styles.textColor = TEAL;
        }
      }
    },
  });
  y = ((doc as unknown as DocInternals).lastAutoTable?.finalY ?? y) + 5;

  if (notCounted.length) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...SAGE);
    const note = `Not counted toward the total: ${notCounted
      .map((q, i) => questionLabel(q, i))
      .join(", ")}. Only the counted answers above add up to ${fmt(totalScore)} / ${fmt(maxScore)}.`;
    const lines = doc.splitTextToSize(note, w - MARGIN * 2);
    doc.text(lines, MARGIN, y);
    y += lines.length * 4.2 + 3;
  }

  if (flagged.length) {
    const reasons = flagged.map(
      (q, i) =>
        `${questionLabel(q, i)}${q.reviewReason ? `: ${q.reviewReason}` : " was flagged during grading and should be checked by the lecturer."}`,
    );
    const lines = reasons.flatMap((r) => doc.splitTextToSize(r, w - MARGIN * 2 - 8));
    const boxH = 10 + lines.length * 4.2;
    if (y + boxH > h - 18) {
      doc.addPage();
      pageBase(doc);
      y = MARGIN + 4;
    }
    doc.setFillColor(...AMBER_BG);
    doc.roundedRect(MARGIN, y, w - MARGIN * 2, boxH, 2, 2, "F");
    doc.setFillColor(...AMBER);
    doc.rect(MARGIN, y + 3, 1.4, boxH - 6, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...AMBER);
    doc.text("Answers to check before finalising", MARGIN + 5, y + 6.5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...INK);
    doc.text(lines, MARGIN + 5, y + 11.5);
    y += boxH + 7;
  }

  // Detailed answers, one card per question, splitting long text.
  if (y > h - 45) {
    doc.addPage();
    pageBase(doc);
    y = MARGIN + 4;
  }
  y = sectionTitle(doc, y, "Answer by answer");

  questions.forEach((q, i) => {
    const label = questionLabel(q, i);
    const conf = asPct(q.confidence);
    const answer = (q.studentAnswer || q.answer || "").trim() || "No answer was extracted for this question.";
    const conceptBits = [
      q.matchedConcepts?.length ? `Matched: ${q.matchedConcepts.join("; ")}` : "",
      q.partialConcepts?.length ? `Partly matched: ${q.partialConcepts.join("; ")}` : "",
      q.missingConcepts?.length ? `Missing: ${q.missingConcepts.join("; ")}` : "",
      q.feedback ? `Lecturer note: ${q.feedback}` : "",
      q.overridden && q.originalScore !== null && q.originalScore !== undefined
        ? `Corrected by lecturer from ${fmt(q.originalScore)}.`
        : "",
    ].filter(Boolean);

    const answerLines = doc.splitTextToSize(answer, w - MARGIN * 2 - 10);
    const conceptLines = conceptBits.flatMap((bit) =>
      doc.splitTextToSize(bit, w - MARGIN * 2 - 10),
    );
    let remainingAnswer = [...answerLines];
    let firstChunk = true;

    while (firstChunk || remainingAnswer.length) {
      const headerH = firstChunk ? 13 : 8;
      const fitsWholeAnswer =
        remainingAnswer.length * 4.4 + conceptLines.length * 4 <= h - 18 - y - headerH - 9;
      const reserve = fitsWholeAnswer ? conceptLines.length * 4 + 4 : 4;
      const spaceForLines = Math.max(
        1,
        Math.floor((h - 18 - y - headerH - reserve) / 4.4),
      );
      const chunk = remainingAnswer.slice(0, spaceForLines);
      remainingAnswer = remainingAnswer.slice(chunk.length);
      // Concept notes belong after the whole answer, so they render
      // on the final chunk when an answer spans pages.
      const showConcepts = remainingAnswer.length === 0 && conceptLines.length > 0;
      const cardH =
        headerH + chunk.length * 4.4 + (showConcepts ? conceptLines.length * 4 + 5 : 5);

      if (y + cardH > h - 16 && y > MARGIN + 6) {
        doc.addPage();
        pageBase(doc);
        y = MARGIN + 4;
        continue;
      }

      doc.setFillColor(255, 255, 255);
      doc.roundedRect(MARGIN, y, w - MARGIN * 2, cardH, 2, 2, "F");
      doc.setDrawColor(...LINE);
      doc.setLineWidth(0.25);
      doc.roundedRect(MARGIN, y, w - MARGIN * 2, cardH, 2, 2, "D");
      doc.setFillColor(...(q.needsReview ? AMBER : q.countedInTotal === false ? SAGE : TEAL));
      doc.rect(MARGIN, y + 3, 1.4, cardH - 6, "F");

      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(...INK);
      doc.text(firstChunk ? label : `${label} (continued)`, MARGIN + 5, y + 6.5);
      doc.setTextColor(...TEAL);
      doc.text(
        `${fmt(q.score)} / ${fmt(q.maxScore)}`,
        w - MARGIN - 5,
        y + 6.5,
        { align: "right" },
      );

      let textY = y + 11;
      if (firstChunk) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.setTextColor(q.needsReview ? AMBER[0] : SAGE[0], q.needsReview ? AMBER[1] : SAGE[1], q.needsReview ? AMBER[2] : SAGE[2]);
        const meta = [
          q.countedInTotal === false ? "Not counted in total" : "Counted in total",
          q.needsReview ? "Needs lecturer review" : "",
          conf !== null ? `Confidence ${conf}%` : "",
        ]
          .filter(Boolean)
          .join(" · ");
        doc.text(meta, MARGIN + 5, textY);
        textY += 5;
      }

      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.setTextColor(45, 58, 52);
      doc.text(chunk, MARGIN + 5, textY);
      textY += chunk.length * 4.4 + 2;

      if (showConcepts) {
        doc.setFontSize(8);
        doc.setTextColor(...SAGE);
        doc.text(conceptLines, MARGIN + 5, textY);
      }

      y += cardH + 5;
      firstChunk = false;
      if (remainingAnswer.length) {
        doc.addPage();
        pageBase(doc);
        y = MARGIN + 4;
      }
    }
  });

  footers(doc, generatedAt);
  return doc;
}

export function createOverallPdf(
  rows: OverallPdfRow[],
  meta: OverallPdfMeta = {},
  logoDataUrl?: string | null,
): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const w = doc.internal.pageSize.getWidth();
  const generatedAt = meta.generatedAt ?? new Date();

  const scored = rows.filter(
    (r) => r.totalScore !== null && r.totalScore !== undefined && r.maxScore,
  );
  const pctOf = (r: OverallPdfRow) =>
    r.maxScore ? Math.round(((r.totalScore ?? 0) / r.maxScore) * 100) : null;
  const pcts = scored.map(pctOf).filter((v): v is number => v !== null);
  const avgPct = pcts.length
    ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length)
    : null;
  const highest = pcts.length ? Math.max(...pcts) : null;
  const lowest = pcts.length ? Math.min(...pcts) : null;
  const reviewRows = rows.filter(
    (r) => (r.needsReviewCount ?? 0) > 0 || r.status === "PENDING_REVIEW",
  );
  const confValues = rows
    .map((r) => asPct(r.confidence))
    .filter((v): v is number => v !== null);
  const avgConf = confValues.length
    ? Math.round(confValues.reduce((a, b) => a + b, 0) / confValues.length)
    : null;

  const courseBits = [
    ...new Set(rows.map((r) => [r.courseCode, r.courseName].filter(Boolean).join(" · ")).filter(Boolean)),
  ];
  let y = header(doc, {
    reportLabel: "Examination results summary",
    title: meta.title || courseBits[0] || "All examinations",
    subtitle:
      meta.subtitle ||
      `${rows.length} script${rows.length === 1 ? "" : "s"} · Generated ${generatedAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })} · Totals count only the answers selected for each script`,
    logoDataUrl,
  });

  y = statTiles(doc, y, [
    { label: "Scripts", value: String(rows.length), note: `${scored.length} with scores` },
    {
      label: "Average",
      value: avgPct !== null ? `${avgPct}%` : "—",
      note: avgConf !== null ? `Avg confidence ${avgConf}%` : "Across scored scripts",
    },
    {
      label: "Highest / lowest",
      value: highest !== null ? `${highest}% / ${lowest}%` : "—",
      note: "Percentage of max score",
    },
    reviewRows.length
      ? {
          label: "Needs review",
          value: String(reviewRows.length),
          note: "Scripts with flagged answers",
          accent: AMBER,
        }
      : { label: "Review status", value: "Clear", note: "No scripts flagged" },
  ]);

  // Grade distribution as quiet ruled bars, one honest chart.
  if (pcts.length) {
    y = sectionTitle(doc, y, "How the class did");
    const bands: [string, number][] = [
      ["A · 70%+", pcts.filter((p) => p >= 70).length],
      ["B · 60-69%", pcts.filter((p) => p >= 60 && p < 70).length],
      ["C · 50-59%", pcts.filter((p) => p >= 50 && p < 60).length],
      ["D · 45-49%", pcts.filter((p) => p >= 45 && p < 50).length],
      ["F · below 45%", pcts.filter((p) => p < 45).length],
    ];
    const maxCount = Math.max(...bands.map((b) => b[1]), 1);
    const barX = MARGIN + 32;
    const barW = w - MARGIN * 2 - 32 - 18;
    bands.forEach(([label, count]) => {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      doc.setTextColor(...SAGE);
      doc.text(label, MARGIN, y + 3.4);
      doc.setFillColor(238, 240, 231);
      doc.roundedRect(barX, y, barW, 4.6, 1, 1, "F");
      if (count > 0) {
        doc.setFillColor(...(label.startsWith("F") ? RED : TEAL));
        doc.roundedRect(barX, y, Math.max(4, (count / maxCount) * barW), 4.6, 1, 1, "F");
      }
      doc.setFont("helvetica", "bold");
      doc.setTextColor(...INK);
      doc.text(String(count), barX + barW + 4, y + 3.6);
      y += 7;
    });
    y += 4;
  }

  y = sectionTitle(doc, y, "Every script");
  const sorted = [...rows].sort((a, b) =>
    (a.studentId || "").localeCompare(b.studentId || "", undefined, { numeric: true }),
  );
  autoTable(doc, {
    ...tableStyles,
    startY: y,
    head: [["Matric number", "Course", "Score", "%", "Confidence", "Status"]],
    body: sorted.length
      ? sorted.map((r) => {
          const pct = pctOf(r);
          const conf = asPct(r.confidence);
          const flags = r.needsReviewCount ?? 0;
          const status =
            flags > 0
              ? `Needs review (${flags})`
              : (r.status || "—").replace(/_/g, " ").toLowerCase();
          return [
            r.studentId || "Not extracted",
            [r.courseCode, r.examTitle].filter(Boolean).join(" · ") || "—",
            r.totalScore !== null && r.totalScore !== undefined && r.maxScore
              ? `${fmt(r.totalScore)} / ${fmt(r.maxScore)}`
              : "—",
            pct !== null ? `${pct}%` : "—",
            conf !== null ? `${conf}%` : "—",
            status,
          ];
        })
      : [["—", "No results to export yet", "—", "—", "—", "—"]],
    columnStyles: {
      0: { fontStyle: "bold" },
      2: { halign: "right" },
      3: { halign: "right" },
      4: { halign: "right" },
    },
    didParseCell: (cell) => {
      if (cell.section === "body" && cell.column.index === 5) {
        const text = String(cell.cell.raw ?? "");
        if (text.startsWith("Needs review") || text.includes("pending")) {
          cell.cell.styles.textColor = AMBER;
          cell.cell.styles.fontStyle = "bold";
        }
      }
    },
  });

  footers(doc, generatedAt);
  return doc;
}
