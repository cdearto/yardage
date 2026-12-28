"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS: [string, string][] = [
  ["/", "Courses"],
  ["/stats", "My stats"],
  ["/swing", "Swing"],
  ["/games", "Games"],
];

/** The main links, with the page you're on marked. */
export function NavLinks() {
  const path = usePathname();
  // A course and a tracked round both belong under Courses.
  const here = (href: string) => (href === "/" ? path === "/" || path.startsWith("/course") || path.startsWith("/play") : path.startsWith(href) || (href === "/swing" && path.startsWith("/tracker")));
  return (
    <nav aria-label="Main">
      {LINKS.map(([href, name]) => (
        <Link key={href} href={href} aria-current={here(href) ? "page" : undefined}>{name}</Link>
      ))}
    </nav>
  );
}
