// Former stat-card structure, honest pilot figures only: five real FUTA
// scripts compared with the lecturer's own marks. A feasibility result,
// stated as one.
const stats = [
  { value: "79.75%", label: "Agreement with the lecturer's marks in the pilot" },
  { value: "4.05", label: "Marks mean absolute error on 20-mark questions" },
  { value: "5", label: "Real scripts graded in the FUTA pilot" },
  { value: "20", label: "Scripts per batch upload" },
];

export default function StatsSection() {
  return (
    <section className="stats-section">
      <div className="container">
        <div className="section-header" data-animate="fade-up">
          <span className="section-tag">Pilot Results</span>
          <h2 className="section-title">What the pilot actually showed</h2>
          <p className="section-desc">
            Tested on real examination scripts at FUTA. Five scripts is a
            feasibility check, not proof, and we would rather say so plainly.
          </p>
        </div>
        <div className="stats-grid" data-animate="fade-up" data-delay="200">
          {stats.map((stat) => (
            <div key={stat.label} className="stat-card">
              <div className="stat-number">{stat.value}</div>
              <div className="stat-label">{stat.label}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
