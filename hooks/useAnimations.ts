"use client";

import { useEffect } from "react";

export function useAnimations() {
  useEffect(() => {
    const animatedElements = document.querySelectorAll("[data-animate]");

    // Reduced motion: mark everything as animated immediately — the CSS
    // media query also forces the final state, this is belt and braces for
    // browsers without it.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      animatedElements.forEach((el) => el.classList.add("animated"));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const target = entry.target as HTMLElement;
            const delay = Number(target.getAttribute("data-delay") ?? "0");
            setTimeout(() => {
              target.classList.add("animated");
            }, delay);
            observer.unobserve(target);
          }
        });
      },
      { threshold: 0.1, rootMargin: "0px 0px -50px 0px" }
    );

    animatedElements.forEach((el) => observer.observe(el));

    return () => observer.disconnect();
  }, []);
}
