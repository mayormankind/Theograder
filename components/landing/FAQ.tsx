"use client";

import { useState } from "react";
import { Minus, Plus } from "lucide-react";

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
    <section className="faq" id="faq">
      <div className="container">
        <div className="section-header" data-animate="fade-up">
          <span className="section-tag">FAQ</span>
          <h2 className="section-title">Common questions</h2>
        </div>
        <div className="faq-list" data-animate="fade-up" data-delay="100">
          {faqs.map((faq, i) => {
            const isOpen = openIndex === i;
            return (
              <div key={faq.q} className={`faq-item ${isOpen ? "active" : ""}`}>
                <button
                  type="button"
                  className="faq-trigger"
                  onClick={() => setOpenIndex(isOpen ? null : i)}
                  aria-expanded={isOpen}
                  aria-controls={`faq-panel-${i}`}
                  id={`faq-trigger-${i}`}
                >
                  <span>{faq.q}</span>
                  {isOpen ? (
                    <Minus size={18} aria-hidden="true" />
                  ) : (
                    <Plus size={18} aria-hidden="true" />
                  )}
                </button>
                <div
                  className="faq-content"
                  id={`faq-panel-${i}`}
                  role="region"
                  aria-labelledby={`faq-trigger-${i}`}
                >
                  <p>{faq.a}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
