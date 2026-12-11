"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import Image from "next/image";
import { ArrowRight, Moon, Sun } from "lucide-react";
import { useUser } from "@/hooks/useUser";
import { useTheme } from "@/components/providers/ThemeProvider";

export default function Navbar() {
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<string>("");
  const { user, loading } = useUser();
  const { theme, mounted, toggleTheme } = useTheme();

  useEffect(() => {
    const sectionIds = ["features", "how-it-works", "preview", "faq"];
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 50);
      if (window.scrollY < 100) setActiveSection("");
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) setActiveSection(entry.target.id);
        });
      },
      { rootMargin: "0px 0px -70% 0px", threshold: 0 }
    );
    sectionIds.forEach((id) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      observer.disconnect();
    };
  }, []);

  const closeMobileMenu = useCallback(() => {
    setIsMobileMenuOpen(false);
    document.body.style.overflow = "";
  }, []);

  const toggleMobileMenu = () => {
    setIsMobileMenuOpen((open) => {
      document.body.style.overflow = open ? "" : "hidden";
      return !open;
    });
  };

  // Close the mobile menu on Escape and restore scroll if it unmounts open.
  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMobileMenu();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = "";
    };
  }, [isMobileMenuOpen, closeMobileMenu]);

  return (
    <>
      <nav className={`nav ${isScrolled ? "scrolled" : ""}`} id="navbar">
        <div className="nav-inner">
          <Link href="/" className="logo">
            <Image
              src="/logo.png"
              alt="TheoGrader Logo"
              width={50}
              height={50}
            />
            <span className="logo-text">
              Theo<span className="logo-accent">Grader</span>
            </span>
          </Link>
          <div className="nav-links" id="navLinks">
            <a href="#features" className={`nav-link ${activeSection === "features" ? "active" : ""}`}>
              Features
            </a>
            <a href="#how-it-works" className={`nav-link ${activeSection === "how-it-works" ? "active" : ""}`}>
              How It Works
            </a>
            <a href="#preview" className={`nav-link ${activeSection === "preview" ? "active" : ""}`}>
              Preview
            </a>
            <a href="#faq" className={`nav-link ${activeSection === "faq" ? "active" : ""}`}>
              FAQ
            </a>
            <Link href="/demo" className="nav-link">
              Demo
            </Link>
          </div>
          <div className="nav-actions">
            <button
              type="button"
              className="theme-toggle-btn"
              onClick={toggleTheme}
              aria-label={mounted && theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            >
              {mounted && theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            {!loading && user ? (
              <Link href="/dashboard" className="btn-primary-sm">
                Dashboard <ArrowRight size={14} />
              </Link>
            ) : (
              <>
                <Link href="/auth/login" className="btn-ghost">
                  Log in
                </Link>
                <Link href="/auth/signup" className="btn-primary-sm">
                  Get Started <ArrowRight size={14} />
                </Link>
              </>
            )}
          </div>
          <button
            className={`mobile-toggle ${isMobileMenuOpen ? "active" : ""}`}
            onClick={toggleMobileMenu}
            aria-label="Toggle menu"
            aria-expanded={isMobileMenuOpen}
            aria-controls="mobileMenu"
          >
            <span></span>
            <span></span>
            <span></span>
          </button>
        </div>
      </nav>

      <div
        className={`mobile-menu ${isMobileMenuOpen ? "active" : ""}`}
        id="mobileMenu"
        aria-hidden={!isMobileMenuOpen}
      >
        <div className="mobile-menu-inner">
          <a href="#features" className="mobile-link" onClick={closeMobileMenu}>
            Features
          </a>
          <a
            href="#how-it-works"
            className="mobile-link"
            onClick={closeMobileMenu}
          >
            How It Works
          </a>
          <a href="#preview" className="mobile-link" onClick={closeMobileMenu}>
            Preview
          </a>
          <a href="#faq" className="mobile-link" onClick={closeMobileMenu}>
            FAQ
          </a>
          <Link href="/demo" className="mobile-link" onClick={closeMobileMenu}>
            Demo
          </Link>
          <div className="mobile-actions">
            <button
              type="button"
              className="theme-toggle-btn theme-toggle-btn-mobile"
              onClick={toggleTheme}
              aria-label={mounted && theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            >
              {mounted && theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
              <span>{mounted && theme === "dark" ? "Light mode" : "Dark mode"}</span>
            </button>
            {!loading && user ? (
              <Link
                href="/dashboard"
                className="btn-primary-full"
                onClick={closeMobileMenu}
              >
                Dashboard
              </Link>
            ) : (
              <>
                <Link
                  href="/auth/login"
                  className="btn-ghost-full"
                  onClick={closeMobileMenu}
                >
                  Log in
                </Link>
                <Link
                  href="/auth/signup"
                  className="btn-primary-full"
                  onClick={closeMobileMenu}
                >
                  Get Started
                </Link>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
