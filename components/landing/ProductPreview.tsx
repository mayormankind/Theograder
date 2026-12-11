import Link from "next/link";
import { ArrowRight, Check, CheckCircle2, Flag, Minus, MinusCircle, XCircle } from "lucide-react";
import { DEMO_EXAM, DEMO_SCRIPTS, demoTotals } from "@/lib/demo-data";

// Former preview-window structure, filled with the fictional demo script
// instead of an invented student, fake URL or confidence percentage.
export default function ProductPreview() {
  const script = DEMO_SCRIPTS[0];
  const { total, max } = demoTotals(script.results);
  const focus = script.results[1]; // Q2, the flagged answer

  return (
    <section className="preview" id="preview">
      <div className="container">
        <div className="section-header" data-animate="fade-up">
          <span className="section-tag">Product Preview</span>
          <h2 className="section-title">
            See the grading
            <br />
            engine in action
          </h2>
          <p className="section-desc">
            A detailed breakdown of how TheoGrader scores and explains every
            answer, shown on a fictional sample script.
          </p>
        </div>
        <div className="preview-window" data-animate="fade-up" data-delay="200">
          <div className="preview-topbar">
            <div className="preview-url">
              <Flag size={14} aria-hidden="true" />
              Sample graded result · Demo data
            </div>
            <Link
              href="/demo"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0f766e] hover:text-[#115e59] dark:text-teal-300"
            >
              Open sample
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
          <div className="preview-body">
            <div className="preview-sidebar">
              <div className="sidebar-header">
                <div className="sidebar-course">{DEMO_EXAM.courseCode}</div>
                <div className="sidebar-meta">{DEMO_EXAM.courseName}</div>
              </div>
              <div className="sidebar-student">
                <div className="student-info">
                  <span className="student-name">Sample script</span>
                  <span className="student-matric">{script.matricNumber}</span>
                </div>
              </div>
              <div className="sidebar-nav">
                {script.results.map((result) => {
                  const counted = result.countedInTotal !== false;
                  const attempted = Boolean(result.studentAnswer);
                  return (
                    <div
                      key={result.questionId}
                      className={`sidebar-item ${result.questionNumber === "2" ? "active" : ""}`}
                    >
                      <span className="item-num">Q{result.questionNumber}</span>
                      <span className="item-label">
                        {!attempted
                          ? "Not attempted"
                          : counted
                            ? "Counted"
                            : "Not counted"}
                      </span>
                      <span className={`item-score ${counted ? "" : "pending"}`}>
                        {attempted ? `${result.score}/${result.maxScore}` : "—"}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="sidebar-total">
                <span>Total</span>
                <span className="total-score">
                  {total}
                  <span className="total-of">/{max}</span>
                </span>
              </div>
            </div>
            <div className="preview-main">
              <div className="main-header">
                <div className="main-title-row">
                  <h3>Question {focus.questionNumber}</h3>
                  <div className="confidence-badge">
                    <Flag size={14} aria-hidden="true" />
                    Needs review
                  </div>
                </div>
                <p className="main-question-text">&quot;{focus.questionText}&quot;</p>
              </div>
              <div className="grading-breakdown">
                <div className="breakdown-header">
                  <h4>Grading Breakdown</h4>
                  <div className="score-display">
                    <span className="score-big">{focus.score}</span>
                    <span className="score-total">/{focus.maxScore}</span>
                  </div>
                </div>
                <div className="concept-matches">
                  {focus.matchedConcepts.map((concept) => (
                    <div key={concept} className="concept-item matched">
                      <div className="concept-status">
                        <CheckCircle2 size={16} aria-hidden="true" />
                      </div>
                      <div className="concept-detail">
                        <span className="concept-name">{concept}</span>
                        <span className="concept-explanation">
                          Matched against the marking scheme.
                        </span>
                      </div>
                      <span className="concept-points">Matched</span>
                    </div>
                  ))}
                  {focus.partialConcepts.map((concept) => (
                    <div key={concept} className="concept-item partial">
                      <div className="concept-status">
                        <MinusCircle size={16} aria-hidden="true" />
                      </div>
                      <div className="concept-detail">
                        <span className="concept-name">{concept}</span>
                        <span className="concept-explanation">
                          Partly there. This is why the answer is flagged for
                          your review.
                        </span>
                      </div>
                      <span className="concept-points">Partial</span>
                    </div>
                  ))}
                  {focus.missingConcepts.map((concept) => (
                    <div key={concept} className="concept-item missed">
                      <div className="concept-status">
                        <XCircle size={16} aria-hidden="true" />
                      </div>
                      <div className="concept-detail">
                        <span className="concept-name">{concept}</span>
                        <span className="concept-explanation">
                          Not found in the student&apos;s answer.
                        </span>
                      </div>
                      <span className="concept-points">Missing</span>
                    </div>
                  ))}
                </div>
                <div className="breakdown-actions">
                  <Link href="/demo" className="action-approve">
                    <Check size={14} aria-hidden="true" /> Review the sample
                  </Link>
                  <span className="action-comment">
                    <Minus size={14} aria-hidden="true" />{" "}
                    {DEMO_EXAM.selectionRule}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
