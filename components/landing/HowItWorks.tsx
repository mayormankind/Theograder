const serif = { fontFamily: "var(--font-serif), Georgia, serif" } as const;

const steps = [
  {
    title: "Set up the exam and marking scheme",
    body: "Add the course, the questions and the rubric points for each one, or let TheoGrader pull them from your marking-scheme document for you to check.",
  },
  {
    title: "Upload the scripts",
    body: "Scan or photograph the answer booklets and upload them in a batch as PDF, PNG or JPG. Each script is matched to a matric number.",
  },
  {
    title: "Answers are read and scored",
    body: "Handwriting is transcribed, split by question and scored against your rubric points. An unanswered question is shown as not attempted, never quietly filled in.",
  },
  {
    title: "Review the flagged scripts",
    body: "Work through the review queue: check the transcription, read the reason a score was flagged, then accept it or change the mark.",
  },
  {
    title: "Finalise and export the results",
    body: "Totals count only the questions your instructions allow. Export the result sheet as CSV when you are satisfied with every mark.",
  },
];

export default function HowItWorks() {
  return (
    <section
      id="how-it-works"
      className="bg-[#f3eee3] text-[#0f1f3d] dark:bg-[#141a17] dark:text-slate-100"
    >
      <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 lg:py-20">
        <h2
          style={serif}
          className="max-w-2xl text-3xl font-medium leading-tight tracking-tight sm:text-4xl"
        >
          From a pile of scripts to a result sheet
        </h2>
        <ol className="mt-10 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step.title} className="flex gap-4">
              <span className="font-mono text-base font-semibold tabular-nums text-[#0f766e] dark:text-teal-300">
                {index + 1}.
              </span>
              <div>
                <h3 className="text-base font-semibold">{step.title}</h3>
                <p className="mt-1.5 text-base leading-relaxed text-slate-600 dark:text-slate-300">
                  {step.body}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
