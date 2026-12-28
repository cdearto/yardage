import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Yardage — scorecards and hole maps",
  description:
    "Find a golf course, pick your tees, see where your handicap strokes fall and keep score.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f0e6" },
    { media: "(prefers-color-scheme: dark)", color: "#10171a" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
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
          <nav aria-label="Main">
            <Link href="/">Courses</Link>
            <Link href="/stats">My stats</Link>
            <Link href="/swing">Swing</Link>
            <Link href="/tracker">Ball tracker</Link>
            <Link href="/games">Games</Link>
          </nav>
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
