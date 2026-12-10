"use client";

import { useEffect, useRef, useState } from "react";

function useCountUp(target: number, duration: number = 2000) {
  const [count, setCount] = useState(0);
  const [hasStarted, setHasStarted] = useState(false);
  const elementRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          setHasStarted(true);
        }
      },
      { threshold: 0.5 },
    );

    if (elementRef.current) observer.observe(elementRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!hasStarted) return;

    // Reduced motion: render the final value, no animation.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setCount(target);
      return;
    }

    const end = target;
    const totalFrames = (duration / 1000) * 60;
    let frame = 0;

    const animate = () => {
      frame++;
      const progress = frame / totalFrames;
      const eased = 1 - Math.pow(1 - progress, 3);
      setCount(Math.round(eased * end));

      if (frame < totalFrames) {
        requestAnimationFrame(animate);
      }
    };

    requestAnimationFrame(animate);
  }, [hasStarted, target, duration]);

  return { count, elementRef };
}

function StatCard({
  target,
  label,
  suffix,
}: {
  target: number;
  label: string;
  suffix: string;
}) {
  const { count, elementRef } = useCountUp(target);
  return (
    <div className="stat-card" ref={elementRef}>
      <div className="stat-number">{count.toLocaleString()}</div>
      <div className="stat-suffix">{suffix}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

export default function StatsSection() {
  // Real product facts. The old "100% AI scores you can override" stat was
  // removed: it read as 100% accuracy. Every score is in fact reviewable
  // and overrideable, so that is stated in words on the page instead of
  // as a percentage. The pilot figure below is the measured one: 5 real
  // scripts graded in the FUTA pilot, 79.75% agreement with the lecturer.
  const stats = [
    { target: 3, label: "Pipeline stages — OCR, segment, score", suffix: "" },
    { target: 1536, label: "Dimensions per answer embedding", suffix: "" },
    { target: 5, label: "Real scripts graded in the FUTA pilot", suffix: "" },
    { target: 20, label: "Scripts per batch upload", suffix: "" },
  ];

  return (
    <section className="stats-section">
      <div className="container">
        <div className="stats-grid" data-animate="fade-up">
          {stats.map((stat, i) => (
            <StatCard key={i} {...stat} />
          ))}
        </div>
      </div>
    </section>
  );
}
