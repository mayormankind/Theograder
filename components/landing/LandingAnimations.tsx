"use client";

import { useAnimations } from "@/hooks/useAnimations";

// Client island: runs the [data-animate] IntersectionObserver on an
// otherwise server-rendered landing page.
export default function LandingAnimations() {
  useAnimations();
  return null;
}
