import { MapPin, Scale, ShieldCheck } from "lucide-react";

export default function Testimonials() {
  // Honest positioning: these are the system's design commitments, not
  // invented endorsements. Swap in real pilot feedback when you have it.
  const principles = [
    {
      text: "The AI proposes a score; the lecturer disposes. Every mark can be reviewed, adjusted, or overridden — and every change is logged in an audit trail.",
      author: "Human-in-the-loop by design",
      role: "You are always the final authority",
      icon: Scale,
      color: "#0f766e",
    },
    {
      text: "An unanswered question gets an explicit zero — never a silent gap. And when the AI provider is unreachable, grading aborts instead of fabricating a score.",
      author: "Grading integrity",
      role: "Deterministic pipeline, honest failures",
      icon: ShieldCheck,
      color: "#38618c",
      featured: true,
    },
    {
      text: "Calibrated for the Nigerian answer booklet — 'Directions to candidates' boilerplate, matric formats like IFS/24/1234, and real handwriting quirks included.",
      author: "Local by design",
      role: "Built around actual exam scripts",
      icon: MapPin,
      color: "#0f1f3d",
    },
  ];

  return (
    <section className="testimonials">
      <div className="container">
        <div className="section-header" data-animate="fade-up">
          <span className="section-tag">Design Principles</span>
          <h2 className="section-title">Principles, not promises</h2>
        </div>
        <div className="testimonial-grid" data-animate="fade-up" data-delay="200">
          {principles.map((t, i) => {
            const Icon = t.icon;
            return (
              <div key={i} className={`testimonial-card ${t.featured ? "featured" : ""}`}>
                <p className="testimonial-text">&quot;{t.text}&quot;</p>
                <div className="testimonial-author">
                  <div className="author-avatar" style={{ background: t.color }}>
                    <Icon size={16} />
                  </div>
                  <div className="author-info">
                    <span className="author-name">{t.author}</span>
                    <span className="author-role">{t.role}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
