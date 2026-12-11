import { Brain, Check, FileText, Flag, ListChecks, Pen, ShieldCheck, UserPen } from "lucide-react";

export default function Features() {
  return (
    <section className="features" id="features">
      <div className="container">
        <div className="section-header" data-animate="fade-up">
          <span className="section-tag">Features</span>
          <h2 className="section-title">
            Everything you need to
            <br />
            grade theory scripts
          </h2>
          <p className="section-desc">
            Five capabilities that take a pile of handwritten scripts to a result sheet you can defend, mark by mark.
          </p>
        </div>
        <div
          className="bento-grid"
          data-animate="fade-up"
          data-delay="200"
         
        >
          {/* Large card: OCR */}
          <div className="bento-card bento-large">
            <div className="bento-card-inner">
              <div className="bento-visual ocr-visual">
                <div className="ocr-demo">
                  <div className="ocr-page">
                    <div className="ocr-line" style={{ width: "90%" }}></div>
                    <div className="ocr-line" style={{ width: "75%" }}></div>
                    <div className="ocr-line" style={{ width: "85%" }}></div>
                    <div className="ocr-line" style={{ width: "60%" }}></div>
                    <div className="ocr-line" style={{ width: "80%" }}></div>
                    <div className="ocr-line" style={{ width: "45%" }}></div>
                    
                  </div>
                  <div className="ocr-arrow">
                    <svg width="40" height="24" viewBox="0 0 40 24" fill="none">
                      <path
                        d="M0 12H36M36 12L26 2M36 12L26 22"
                        stroke="#2dd4a8"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                    </svg>
                  </div>
                  <div className="ocr-output">
                    <div className="ocr-text-line">
                      <span className="ocr-highlight">The mitochondria</span> is
                      the
                    </div>
                    <div className="ocr-text-line">powerhouse of the cell.</div>
                    <div className="ocr-text-line">
                      It produces <span className="ocr-highlight">ATP</span>{" "}
                      through
                    </div>
                    <div className="ocr-text-line">
                      oxidative
                      <span className="ocr-highlight">phosphorylation</span>
                    </div>
                    <div className="ocr-cursor"></div>
                  </div>
                </div>
              </div>
              <div className="bento-info">
                <div className="bento-icon-wrap">
                  <FileText size={18} />
                </div>
                <h3>OCR Script Processing</h3>
                <p>
                  Vision-language OCR tuned for the Nigerian answer-booklet
                  format. Handles cursive, print, and mixed scripts across
                  handwritten examination papers.
                </p>
              </div>
            </div>
          </div>

          {/* Medium card: Rubric-Based */}
          <div className="bento-card bento-medium">
            <div className="bento-card-inner">
              <div className="bento-visual rubric-visual">
                <div className="rubric-demo">
                  <div className="rubric-row">
                    <span className="rubric-criterion">Definition</span>
                    <div className="rubric-dots">
                      <span className="dot active"></span>
                      <span className="dot active"></span>
                      <span className="dot active"></span>
                      <span className="dot"></span>
                    </div>
                    <span className="rubric-score">3/4</span>
                  </div>
                  <div className="rubric-row">
                    <span className="rubric-criterion">Examples</span>
                    <div className="rubric-dots">
                      <span className="dot active"></span>
                      <span className="dot active"></span>
                      <span className="dot"></span>
                      <span className="dot"></span>
                    </div>
                    <span className="rubric-score">2/4</span>
                  </div>
                  <div className="rubric-row">
                    <span className="rubric-criterion">Analysis</span>
                    <div className="rubric-dots">
                      <span className="dot active"></span>
                      <span className="dot active"></span>
                      <span className="dot active"></span>
                      <span className="dot active"></span>
                    </div>
                    <span className="rubric-score">4/4</span>
                  </div>
                </div>
              </div>
              <div className="bento-info">
                <div className="bento-icon-wrap">
                  <ListChecks size={18} />
                </div>
                <h3>Rubric-Based Grading</h3>
                <p>
                  Define your marking scheme once. TheoGrader maps every answer to
                  your rubric criteria automatically.
                </p>
              </div>
            </div>
          </div>

          {/* Medium card: Semantic Similarity */}
          <div className="bento-card bento-medium">
            <div className="bento-card-inner">
              <div className="bento-visual semantic-visual">
                <div className="semantic-demo">
                  <div className="semantic-node node-center">
                    <span>Embeddings</span>
                  </div>
                  <div className="semantic-node node-1">
                    <span>Student Answer</span>
                  </div>
                  <div className="semantic-node node-2">
                    <span>Model Answer</span>
                  </div>
                  <div className="semantic-node node-3">
                    <span>Matched</span>
                  </div>
                  <svg className="semantic-lines" viewBox="0 0 300 200">
                    <line
                      x1="150"
                      y1="100"
                      x2="50"
                      y2="40"
                      stroke="#2dd4a8"
                      strokeWidth="2"
                      opacity="0.4"
                    />
                    <line
                      x1="150"
                      y1="100"
                      x2="250"
                      y2="40"
                      stroke="#38618c"
                      strokeWidth="2"
                      opacity="0.4"
                    />
                    <line
                      x1="150"
                      y1="100"
                      x2="150"
                      y2="170"
                      stroke="#0f766e"
                      strokeWidth="2"
                      opacity="0.4"
                    />
                  </svg>
                </div>
              </div>
              <div className="bento-info">
                <div className="bento-icon-wrap">
                  <Brain size={18} />
                </div>
                <h3>Semantic Similarity</h3>
                <p>
                  Powered by text embeddings, we compare meaning — not just
                  keywords. Students get credit for correct concepts expressed
                  differently.
                </p>
              </div>
            </div>
          </div>

          {/* Small card: Confidence */}
          <div className="bento-card bento-small">
            <div className="bento-card-inner">
              <div className="bento-visual confidence-visual">
                <div className="mx-auto max-w-xs rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-left text-sm leading-snug text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <Flag size={16} aria-hidden="true" />
                    Needs review
                  </span>
                  Uncertain scores wait in your review queue with the reason
                  attached, instead of being finalised quietly.
                </div>
              </div>
              <div className="bento-info">
                <div className="bento-icon-wrap">
                  <ShieldCheck size={18} />
                </div>
                <h3>Confidence & Explainability</h3>
                <p>
                  Every score comes with an explanation of which rubric points
                  matched, partly matched or were missing.
                </p>
              </div>
            </div>
          </div>

          {/* Small card: Lecturer Review */}
          <div className="bento-card bento-small">
            <div className="bento-card-inner">
              <div className="bento-visual review-visual">
                <div className="review-demo">
                  <div className="review-item">
                    <div className="review-q">
                      Q3. Score: <span className="review-score">6/10</span>
                    </div>
                    <div className="review-actions-mini">
                      <button
                        title="approve button"
                        className="review-btn approve"
                      >
                        <Check size={12} />
                      </button>
                      <button
                        title="review button"
                        className="review-btn override"
                      >
                        <Pen size={12} />
                      </button>
                    </div>
                  </div>
                  <div className="review-override-panel">
                    <span className="override-label">Override to:</span>
                    <input
                      title="overide input"
                      type="text"
                      defaultValue="8"
                      className="override-input"
                      readOnly
                    />
                    <span className="override-label">/10</span>
                  </div>
                </div>
              </div>
              <div className="bento-info">
                <div className="bento-icon-wrap">
                  <UserPen size={18} />
                </div>
                <h3>Lecturer Review & Override</h3>
                <p>
                  You&apos;re always in control. Accept, adjust, or override any
                  AI-generated score with full audit trail.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
