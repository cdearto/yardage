import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import Link from "next/link";
import { NavLinks } from "@/components/NavLinks";
import "./globals.css";

// One family for everything: its width axis gives the condensed headings and numbers.
const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-archivo", display: "swap" });

export const metadata: Metadata = {
  title: "Yardage — scorecards and hole maps",
  description:
    "Find a golf course, pick your tees, see where your handicap strokes fall and keep score.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#0b5d3b" },
    { media: "(prefers-color-scheme: dark)", color: "#06241a" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={archivo.variable}>
      <body>
        <header className="site-header">
          <Link href="/" className="wordmark">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path d="M7 21V3l10 4.5L7 12" fill="var(--flag)" stroke="var(--flag)" strokeWidth="1.5" strokeLinejoin="round" />
              <path d="M7 21V3" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
              <ellipse cx="9" cy="21" rx="6" ry="1.4" fill="currentColor" opacity=".25" />
            </svg>
            Yardage
          </Link>
          <NavLinks />
        </header>
        <main className="page">{children}</main>
        <footer className="site-footer">
          <p>
            Course data by <a href="https://golfkit.dev">GolfKit</a> from Grassy. Hole
            geometry ©{" "}
            <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>
            , ODbL.
          </p>
          <p>Your scores and rounds stay in this browser.</p>
        </footer>
      </body>
    </html>
  );
}
