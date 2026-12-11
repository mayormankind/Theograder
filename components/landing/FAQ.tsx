"use client";

import { useState } from "react";
import { Minus, Plus } from "lucide-react";

const serif = { fontFamily: "var(--font-serif), Georgia, serif" } as const;

const faqs = [
  {
    q: "How accurate is the reading of handwritten scripts?",
    a: "Scripts are transcribed with a vision model, prompted to copy handwriting as written, including spelling errors, and to mark unclear words as [illegible] rather than guess. Anything uncertain is flagged for your review queue instead of being scored quietly.",
  },
  {
    q: "Can I use my own marking scheme?",
    a: "Yes. You define the marking scheme, model answers and rubric points for each question, either by typing them in or by letting TheoGrader extract them from your marking-scheme document for you to check. The scheme is yours; the system marks to it.",
  },
  {
    q: "How are answers actually scored?",
    a: "Each answer is compared with every point in your rubric by meaning, not by exact wording. Matched points earn their marks and close matches earn part of them, so a student who explains a concept correctly in different words still scores.",
  },
  {
    q: "Can I change a score I disagree with?",
    a: "Yes. Every score can be accepted, adjusted or overridden completely, and all changes are logged in an audit trail. Flagged scripts wait for your decision before anything is finalised.",
  },
  {
    q: "What happens to questions a student did not answer?",
    a: "They are shown as not attempted and left out of the total, along with any question your instructions drop, such as the lowest score when students answer any three of five. The result sheet shows counted and not-counted questions separately.",
  },
  {
    q: "Is my data secure?",
    a: "Accounts are session-protected with encrypted cookies, passwords are hashed, and script files live in storage paths scoped to each lecturer. The grading pipeline only ever sees the script text and the rubric, never student records.",
  },
  {
    q: "How much does it cost?",
    a: "TheoGrader is currently in early access. Each lecturer gets one free account with full feature access, so you can grade a real set of scripts before deciding anything.",
  },
];

export default function FAQ() {
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  return (
    <section
      id="faq"
      className="bg-[#f3eee3] text-[#0f1f3d] dark:bg-[#141a17] dark:text-slate-100"
    >
      <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 lg:py-20">
        <h2
          style={serif}
          className="max-w-2xl text-3xl font-medium leading-tight tracking-tight sm:text-4xl"
        >
          Common questions
        </h2>
        <div className="mt-10 max-w-3xl divide-y divide-[#e3ddd0] border-y border-[#e3ddd0] dark:divide-[#2a332e] dark:border-[#2a332e]">
          {faqs.map((faq, i) => {
            const isOpen = openIndex === i;
            return (
              <div key={faq.q}>
                <h3>
                  <button
                    type="button"
                    onClick={() => setOpenIndex(isOpen ? null : i)}
                    aria-expanded={isOpen}
                    aria-controls={`faq-panel-${i}`}
                    id={`faq-trigger-${i}`}
                    className="flex w-full items-center justify-between gap-4 py-5 text-left text-base font-semibold transition-colors hover:text-[#0f766e] dark:hover:text-teal-300"
                  >
                    <span>{faq.q}</span>
                    {isOpen ? (
                      <Minus
                        size={18}
                        aria-hidden="true"
                        className="shrink-0 text-[#0f766e] dark:text-teal-300"
                      />
                    ) : (
                      <Plus
                        size={18}
                        aria-hidden="true"
                        className="shrink-0 text-[#0f766e] dark:text-teal-300"
                      />
                    )}
                  </button>
                </h3>
                {isOpen ? (
                  <div
                    id={`faq-panel-${i}`}
                    role="region"
                    aria-labelledby={`faq-trigger-${i}`}
                    className="pb-6"
                  >
                    <p className="max-w-2xl text-base leading-relaxed text-slate-600 dark:text-slate-300">
                      {faq.a}
                    </p>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
