import Image from "next/image";
import Link from "next/link";
import { Code2 } from "lucide-react";

export default function Footer() {
  return (
    <footer className="footer">
      <div className="container">
        <div className="footer-top">
          <div className="footer-brand">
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
            <p className="footer-desc">
              Intelligent assessment grading system built specifically for
              Nigerian universities.
            </p>
          </div>
          <div className="footer-links">
            <div className="footer-col">
              <h5>Product</h5>
              <a href="#features">Features</a>
              <a href="#how-it-works">How It Works</a>
              <a href="#preview">Preview</a>
              <a href="#faq">FAQ</a>
            </div>
            <div className="footer-col">
              <h5>Get Started</h5>
              <Link href="/auth/signup">Create account</Link>
              <Link href="/auth/login">Log in</Link>
            </div>
            <div className="footer-col">
              <h5>Company</h5>
              <Link href="/about">About</Link>
              <Link href="/contact">Contact</Link>
              <Link href="/privacy">Privacy Policy</Link>
              <Link href="/terms">Terms of Service</Link>
            </div>
            <div className="footer-col">
              <h5>Developers</h5>
              <a href="/openapi.json" rel="nofollow">API Spec (OpenAPI)</a>
              <a href="/llms.txt" rel="nofollow">llms.txt</a>
              <a href="/.well-known/mcp" rel="nofollow">MCP Manifest</a>
              <a
                href="https://github.com/mayormankind/Theograder"
                target="_blank"
                rel="noopener noreferrer"
              >
                <Code2 size={14} style={{ verticalAlign: "-2px", marginRight: 6 }} />
                Source code
              </a>
            </div>
          </div>
        </div>
        <div className="footer-bottom">
          <span>
            © {new Date().getFullYear()} TheoGrader. Final-year research
            project.
          </span>
          <div className="footer-social"></div>
        </div>
      </div>
    </footer>
  );
}
