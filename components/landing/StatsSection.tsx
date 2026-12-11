const serif = { fontFamily: "var(--font-serif), Georgia, serif" } as const;

// The only measured figures we publish: the FUTA pilot. Five real scripts,
// graded against the lecturer's own marks. A feasibility result, stated as
// one, not dressed up as validation.
const stats = [
  {
    value: "79.75%",
    label: "agreement with the lecturer's marks in the pilot",
  },
  {
    value: "4.05",
    label: "marks mean absolute error on 20-mark questions",
  },
  {
    value: "5",
    label: "real scripts graded in the FUTA pilot",
  },
];

export default function StatsSection() {
  return (
    <section className="bg-[#f3eee3] text-[#0f1f3d] dark:bg-[#141a17] dark:text-slate-100">
      <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 lg:py-20">
        <h2
          style={serif}
          className="max-w-2xl text-3xl font-medium leading-tight tracking-tight sm:text-4xl"
        >
          What the pilot actually showed
        </h2>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-600 dark:text-slate-300">
          TheoGrader was tested on real examination scripts at FUTA and
          compared with the lecturer&rsquo;s own marking. Five scripts is a
          feasibility check, not proof, and we would rather say so plainly
          than round it up.
        </p>
        <dl className="mt-10 grid gap-8 border-t border-[#e3ddd0] pt-8 dark:border-[#2a332e] sm:grid-cols-3">
          {stats.map((stat) => (
            <div key={stat.label}>
              <dd className="font-mono text-4xl font-semibold tabular-nums">
                {stat.value}
              </dd>
              <dt className="mt-2 max-w-xs text-base leading-relaxed text-slate-600 dark:text-slate-300">
                {stat.label}
              </dt>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
