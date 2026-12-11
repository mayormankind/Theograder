import { MapPin, Scale, ShieldCheck } from "lucide-react";
import type { LucideIcon } from "lucide-react";

const serif = { fontFamily: "var(--font-serif), Georgia, serif" } as const;

// Honest positioning: these are the system's design commitments, not
// invented endorsements. Swap in real pilot feedback when there is some.
const principles: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: Scale,
    title: "The lecturer has the final say",
    body: "TheoGrader proposes a score; you dispose. Every mark can be reviewed, adjusted or overridden, and every change is logged in an audit trail.",
  },
  {
    icon: ShieldCheck,
    title: "No invented marks",
    body: "An unanswered question is shown as not attempted, never a silent gap in the total. And if the grading service cannot be reached, grading stops instead of fabricating a score.",
  },
  {
    icon: MapPin,
    title: "Built around Nigerian scripts",
    body: "Made for the local answer booklet: the directions-to-candidates page, matric number formats and the handwriting quirks that come with real examination scripts.",
  },
];

export default function Testimonials() {
  return (
    <section className="bg-[#faf7f1] text-[#0f1f3d] dark:bg-[#101613] dark:text-slate-100">
      <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 lg:py-20">
        <h2
          style={serif}
          className="max-w-2xl text-3xl font-medium leading-tight tracking-tight sm:text-4xl"
        >
          Design principles, stated plainly
        </h2>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-600 dark:text-slate-300">
          No testimonials yet, so none are invented here. These are the rules
          the system is built to keep.
        </p>
        <ul className="mt-10 divide-y divide-[#e3ddd0] border-y border-[#e3ddd0] dark:divide-[#2a332e] dark:border-[#2a332e]">
          {principles.map((principle) => {
            const Icon = principle.icon;
            return (
              <li
                key={principle.title}
                className="grid gap-2 py-6 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-8"
              >
                <h3 className="flex items-start gap-2.5 text-base font-semibold">
                  <Icon
                    size={18}
                    aria-hidden="true"
                    className="mt-0.5 shrink-0 text-[#0f766e] dark:text-teal-300"
                  />
                  {principle.title}
                </h3>
                <p className="text-base leading-relaxed text-slate-600 dark:text-slate-300">
                  {principle.body}
                </p>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
