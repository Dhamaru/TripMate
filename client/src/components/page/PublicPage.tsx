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

/** Numbered clauses at a reading width, with the title standing beside them. */
export function LegalPage({
  title,
  updated,
  clauses,
}: {
  title: string;
  updated: string;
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
