"use client";

import { useState } from "react";
import { Plus, Minus } from "lucide-react";

export default function FAQ() {
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  const faqs = [
    {
      q: "How accurate is the OCR for handwritten scripts?",
      a: "Scripts are transcribed with GPT-4o-mini Vision, prompted to copy handwriting verbatim (including spelling errors) and to mark unclear words as [illegible] rather than guess. Every page carries a confidence flag, and low-quality extractions are re-run — anything uncertain lands in your review queue.",
    },
    {
      q: "Can I customize the rubric for my course?",
      a: "Absolutely. You define your own marking scheme, model answers, and grading criteria for each question — build it manually or let the AI extract it from your marking-scheme document. TheoGrader adapts to your rubric, not the other way around.",
    },
    {
      q: "How does the AI actually score answers?",
      a: "Each answer is converted to a semantic embedding and compared to every point in your rubric using cosine similarity. Matched concepts earn full credit, close matches earn partial credit — so a student who explains a concept correctly in different words still scores.",
    },
    {
      q: "Can I override the AI's scores?",
      a: "Yes — every score can be accepted, adjusted, or completely overridden, and all changes are logged in an audit trail. You are always the final authority.",
    },
    {
      q: "Is my data secure?",
      a: "Accounts are session-protected with encrypted cookies, passwords are hashed, and script files live in scoped storage paths per lecturer. The AI pipeline only ever sees the script text and rubric — never student records.",
    },
    {
      q: "How much does it cost?",
      a: "TheoGrader is currently in early access. Each lecturer gets one free account with full feature access — sign up to try it.",
    },
  ];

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
              <div key={i} className={`faq-item ${isOpen ? "active" : ""}`}>
                <button
                  className="faq-trigger"
                  onClick={() => setOpenIndex(isOpen ? null : i)}
                  aria-expanded={isOpen}
                  aria-controls={`faq-panel-${i}`}
                  id={`faq-trigger-${i}`}
                >
                  <span>{faq.q}</span>
                  {isOpen ? <Minus size={18} /> : <Plus size={18} />}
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
