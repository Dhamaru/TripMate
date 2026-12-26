import { TripMateLogo } from "@/components/TripMateLogo";
import type { ReactNode } from "react";
import { Link } from "wouter";
import { ThemeToggle } from "@/components/room/RoomParts";
import "./public.css";

/** Links every signed-out page ends with. */
export function PublicFooter({ children }: { children?: ReactNode }) {
  return (
    <footer className="public-end">
      {children ?? <TripMateLogo className="room-wordmark" />}
      <nav aria-label="More">
        <Link href="/help" className="link">
          Help
        </Link>
        <Link href="/contact" className="link">
          Contact
        </Link>
        <Link href="/privacy" className="link">
          Privacy
        </Link>
        <Link href="/terms" className="link">
          Terms
        </Link>
      </nav>
    </footer>
  );
}

/** Frame for help, contact and the legal pages, signed in or not. */
export function PublicPage({ children }: { children: ReactNode }) {
  return (
    <div className="public">
      <header className="public-top">
        <Link href="/" className="room-wordmark" aria-label="TripMate, back to the start">
          <TripMateLogo />
        </Link>
        <ThemeToggle />
      </header>
      <main className="page">{children}</main>
      <PublicFooter />
    </div>
  );
}

export interface Clause {
  title: string;
  body: ReactNode;
}

/** Who runs TripMate and where to complain. The same words on both legal pages. */
export const RunBy = () => (
  <p>
    TripMate is run by K Sai Dhamarunath and B Kumar Sai Naidu as individuals. Grievance officer: K
    Sai Dhamarunath,{" "}
    <a className="link" href="mailto:kasivasi2005@gmail.com">
      kasivasi2005@gmail.com
    </a>
    . Email your complaint and we'll acknowledge it within 24 hours.
  </p>
);

/** Numbered clauses at a reading width, with the title standing beside them. */
export function LegalPage({
  title,
  updated,
  intro,
  clauses,
}: {
  title: string;
  updated: string;
  intro?: string;
  clauses: Clause[];
}) {
  return (
    <PublicPage>
      <div className="split">
        <header className="page-head split-stay">
          <h1>{title}</h1>
          <p>Last updated {updated}</p>
        </header>
        <div className="legal">
          {intro && <p className="mb-8">{intro}</p>}
          {clauses.map((c, i) => (
            <section key={c.title}>
              <h2>
                {i + 1}. {c.title}
              </h2>
              {c.body}
            </section>
          ))}
        </div>
      </div>
    </PublicPage>
  );
}
