import { LogoLink, TripMateLogo } from "@/components/TripMateLogo";
import { lazy, Suspense, type ReactNode } from "react";
import { Still } from "@/components/page/PageParts";
import { useAuthStore } from "@/store";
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

// Only people who are signed in need the menu, so nobody else downloads it.
const AppLayout = lazy(() => import("@/components/layout/Layout"));

/** The app's own menu around a page that's also open to visitors. */
export function WithMenu({ children, visitor }: { children: ReactNode; visitor: ReactNode }) {
  const signedIn = useAuthStore((s) => s.isAuthenticated && !(s.user as any)?.isRoomGuest);
  if (!signedIn) return visitor;
  return (
    <Suspense fallback={<Still label="Opening TripMate" />}>
      <AppLayout>{children}</AppLayout>
    </Suspense>
  );
}

/** Frame for help, contact and the legal pages. Signed in, the menu stays. */
export function PublicPage({ children }: { children: ReactNode }) {
  const inside = (
    <>
      {children}
      <div className="mt-12">
        <PublicFooter />
      </div>
    </>
  );
  return <WithMenu visitor={<Frame>{children}</Frame>}>{inside}</WithMenu>;
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="public">
      <header className="public-top">
        <LogoLink />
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
