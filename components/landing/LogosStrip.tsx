export default function LogosStrip() {
  const institutions = [
    "University of Lagos",
    "University of Ibadan",
    "OAU Ile-Ife",
    "University of Nigeria",
    "ABU Zaria",
    "FUTA",
    "LASU",
    "Covenant University",
  ];

  return (
    <section className="logos-strip">
      <div className="container">
        <p className="logos-label">Designed for universities across Nigeria</p>
        <div className="logos-track">
          <div className="logos-slide">
            {institutions.map((name, i) => (
              <div key={i} className="logo-item">{name}</div>
            ))}
            {/* Duplicate set for the seamless marquee loop */}
            {institutions.map((name, i) => (
              <div key={`dup-${i}`} className="logo-item" aria-hidden="true">{name}</div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
