import {
  ClipboardCheck,
  FileText,
  Flag,
  ListChecks,
  Table2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

const serif = { fontFamily: "var(--font-serif), Georgia, serif" } as const;

const features: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: FileText,
    title: "Reads the handwriting in each script",
    body: "Scanned or photographed answer booklets are transcribed answer by answer. Unclear words are marked as illegible instead of guessed, so you can see exactly what the system could and could not read.",
  },
  {
    icon: ListChecks,
    title: "Marks against your marking scheme",
    body: "You set the rubric points and model answer for each question once. Each student's answer is then compared with those points, so a correct explanation in different words still earns its marks.",
  },
  {
    icon: Flag,
    title: "Flags what needs your eye",
    body: "Low-confidence scores and answers that may have been split across questions land in a review queue with the reason attached. Nothing uncertain is finalised behind your back.",
  },
  {
    icon: ClipboardCheck,
    title: "You accept, adjust or override",
    body: "Every proposed mark can be changed, and every change is kept in an audit trail. The total only counts the questions your instructions say should count.",
  },
  {
    icon: Table2,
    title: "A result sheet you can hand over",
    body: "Final scores export to CSV for your department's records, with counted and not-counted questions shown separately rather than folded into one number.",
  },
];

export default function Features() {
  return (
    <section
      id="features"
      className="bg-[#faf7f1] text-[#0f1f3d] dark:bg-[#101613] dark:text-slate-100"
    >
      <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 lg:py-20">
        <h2
          style={serif}
          className="max-w-2xl text-3xl font-medium leading-tight tracking-tight sm:text-4xl"
        >
          What it does with a pile of scripts
        </h2>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-600 dark:text-slate-300">
          The marking stays yours. TheoGrader does the reading, the first pass
          against the scheme and the adding up.
        </p>
        <ul className="mt-10 divide-y divide-[#e3ddd0] border-y border-[#e3ddd0] dark:divide-[#2a332e] dark:border-[#2a332e]">
          {features.map((feature) => {
            const Icon = feature.icon;
            return (
              <li
                key={feature.title}
                className="grid gap-2 py-6 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-8"
              >
                <h3 className="flex items-start gap-2.5 text-base font-semibold">
                  <Icon
                    size={18}
                    aria-hidden="true"
                    className="mt-0.5 shrink-0 text-[#0f766e] dark:text-teal-300"
                  />
                  {feature.title}
                </h3>
                <p className="text-base leading-relaxed text-slate-600 dark:text-slate-300">
                  {feature.body}
                </p>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
