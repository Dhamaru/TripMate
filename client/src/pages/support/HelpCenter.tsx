import { useMemo, useState } from "react";
import { Link } from "wouter";
import { Field, PageHead } from "@/components/page/PageParts";
import { PublicPage } from "@/components/page/PublicPage";
import { Input } from "@/components/ui/input";

type Topic = "start" | "offline" | "sharing";

const TOPICS: { id: Topic; title: string; blurb: string }[] = [
  { id: "start", title: "Getting started", blurb: "Accounts, planning and finding your way." },
  { id: "offline", title: "Offline maps", blurb: "Saving areas and travelling without signal." },
  { id: "sharing", title: "Trips and sharing", blurb: "Inviting people, links and budgets." },
];

const FAQS: { topic: Topic; q: string; a: string }[] = [
  {
    topic: "start",
    q: "How do I create a new trip?",
    a: "On Home, tap New trip. Enter where you're going, your dates and budget, then write the plan yourself or let Atlas draft one you can edit.",
  },
  {
    topic: "start",
    q: "Can I try TripMate without an account?",
    a: "Yes, continue as a guest. Guest trips are removed after 30 days, so create a free account to keep them.",
  },
  {
    topic: "start",
    q: "How do I change or reorder activities?",
    a: "Open the trip's plan. Drag activities to reorder them, or use the edit and delete buttons on each one.",
  },
  {
    topic: "offline",
    q: "Can I use TripMate offline?",
    a: "Yes. In Maps, download the area you need before you lose signal. Trips you've opened recently also stay readable offline.",
  },
  {
    topic: "offline",
    q: "My downloaded map is blank offline. What happened?",
    a: "The download may not have finished, or your browser cleared its storage. Reconnect, open Maps and download the region again.",
  },
  {
    topic: "sharing",
    q: "How do I plan a trip with friends?",
    a: "Open the trip and tap Invite friends. Send the link to your group, and they can vote without an account. To let someone change the plan, invite them by email as an editor.",
  },
  {
    topic: "sharing",
    q: "How does a share link work?",
    a: "Share creates a read-only link to the plan without your budget, notes or expenses. Turning sharing off stops the old link working straight away.",
  },
  {
    topic: "sharing",
    q: "Why isn't an expense in my budget total?",
    a: "Totals add up expenses in the trip's own currency. Expenses in other currencies are listed separately under the total.",
  },
  {
    topic: "start",
    q: "Is my data private?",
    a: "Your trips are only visible to you and the people you invite, unless you turn on a share link. Everything is sent over a secure (HTTPS) connection.",
  },
];

export default function HelpCenter() {
  const [query, setQuery] = useState("");
  const [topic, setTopic] = useState<Topic | null>(null);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FAQS.filter(
      (f) =>
        (!topic || f.topic === topic) &&
        (!q || f.q.toLowerCase().includes(q) || f.a.toLowerCase().includes(q)),
    );
  }, [query, topic]);

  return (
    <PublicPage>
      <div className="split">
        <div className="split-stay grid gap-6">
          <PageHead title="Help" />
          <Field id="help-search" label="Search the answers">
            <Input
              id="help-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              data-testid="input-help-search"
            />
          </Field>
          <div className="grid gap-2" role="group" aria-label="Topics">
            {TOPICS.map((t) => (
              <button
                key={t.id}
                type="button"
                className="pick"
                onClick={() => setTopic(topic === t.id ? null : t.id)}
                aria-pressed={topic === t.id}
                data-testid={`help-topic-${t.id}`}
              >
                <strong>{t.title}</strong>
                <span>{t.blurb}</span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <h2>{topic ? TOPICS.find((t) => t.id === topic)!.title : "Common questions"}</h2>
          {shown.length === 0 ? (
            <p className="mt-4 text-muted-foreground" data-testid="help-no-results">
              Nothing matches “{query}”.{" "}
              <Link href="/contact" className="text-foreground underline">
                Ask us directly
              </Link>
              .
            </p>
          ) : (
            <div className="rows answers mt-2">
              {shown.map((faq) => (
                <article key={faq.q}>
                  <h3>{faq.q}</h3>
                  <p>{faq.a}</p>
                </article>
              ))}
            </div>
          )}
          <Link href="/contact" className="btn mt-4">
            Still stuck? Write to us
          </Link>
        </div>
      </div>
    </PublicPage>
  );
}
