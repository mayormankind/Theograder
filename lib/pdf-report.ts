import {
  createIndividualPdf,
  createOverallPdf,
  type IndividualPdfData,
  type OverallPdfMeta,
  type OverallPdfRow,
} from "@/lib/pdf-design";

export type { IndividualPdfData, OverallPdfMeta, OverallPdfRow };

let logoPromise: Promise<string | null> | null = null;

/** Fetch the TheoGrader logo once and cache it as a data URL for jsPDF. */
function loadLogoDataUrl(): Promise<string | null> {
  if (!logoPromise) {
    logoPromise = fetch("/logo.png")
      .then(async (res) => {
        if (!res.ok) return null;
        const blob = await res.blob();
        return await new Promise<string | null>((resolve) => {
          const reader = new FileReader();
          reader.onload = () =>
            resolve(typeof reader.result === "string" ? reader.result : null);
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(blob);
        });
      })
      .catch(() => null);
  }
  return logoPromise;
}

const safeName = (value: string, fallback: string) =>
  value.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || fallback;

/** Download the redesigned individual report for one script. */
export async function generateIndividualReportPDF(
  gradingResult: IndividualPdfData,
): Promise<void> {
  const logo = await loadLogoDataUrl();
  const doc = createIndividualPdf(gradingResult, logo);
  const matric =
    gradingResult.script?.studentId || gradingResult.studentId || "report";
  const course =
    gradingResult.exam?.courseCode || gradingResult.courseCode || "";
  doc.save(
    `${safeName([course, matric].filter(Boolean).join("-"), "theograder-report")}.pdf`,
  );
}

/** Download the redesigned overall results summary. */
export async function generateOverallReportPDF(
  rows: OverallPdfRow[],
  meta: OverallPdfMeta = {},
): Promise<void> {
  const logo = await loadLogoDataUrl();
  const doc = createOverallPdf(rows, meta, logo);
  doc.save(
    `theograder-results-summary-${new Date().toISOString().split("T")[0]}.pdf`,
  );
}
