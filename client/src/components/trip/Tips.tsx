import { useState } from "react";
import { Link } from "wouter";
import { useAuthStore } from "@/store";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { TIP_GROUPS, readSwap, readTip, tipGroup, type TipGroup } from "@/lib/tips";
import "./tips.css";

const FIRST = 3;

export interface TripTips {
  hacks?: string[];
  economicalAlternatives?: string[];
  /** When the server got them; the AI doesn't say when it wrote them. */
  fetchedAt?: string;
}

interface TipsProps {
  tips: TripTips;
  tripId: string;
  destination: string;
}

/** Good to know and Ways to spend less: short cards, three at a time. */
export function Tips({ tips, tripId, destination }: TipsProps) {
  const list = (tips.hacks ?? []).filter((t) => typeof t === "string" && t.trim());
  const swaps = (tips.economicalAlternatives ?? []).filter(
    (t) => typeof t === "string" && t.trim(),
  );
  const groups = ([...TIP_GROUPS, "More"] as TipGroup[])
    .map((name) => [name, list.filter((t) => tipGroup(t) === name)] as const)
    .filter(([, its]) => its.length);
  const on = tips.fetchedAt ? new Date(tips.fetchedAt) : null;
  const report = { tripId, destination };

  return (
    <>
      <p className="mt-1 text-muted-foreground" data-testid="tips-by">
        Written by AI
        {on && !Number.isNaN(+on)
          ? `, fetched ${on.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}`
          : ""}
        . It can be wrong, so check before you go.
      </p>
      {groups.map(([name, its]) => (
        <Group key={name} title={name} count={its.length}>
          {(shown) =>
            its.slice(0, shown).map((text) => {
              const tip = readTip(text);
              return (
                <li key={text} className="tip">
                  <h4>{tip.action}</h4>
                  {tip.why && <p>{tip.why}</p>}
                  {tip.more && (
                    <details>
                      <summary>More</summary>
                      <p>{tip.more}</p>
                    </details>
                  )}
                  {tip.price && <Price price={tip.price} />}
                  <Report text={text} {...report} />
                </li>
              );
            })
          }
        </Group>
      ))}
      {swaps.length > 0 && (
        <Group title="Ways to spend less" count={swaps.length} top>
          {(shown) =>
            swaps.slice(0, shown).map((text) => {
              const swap = readSwap(text);
              return (
                <li key={text} className="tip">
                  <dl className="tip-swap" data-one={!swap.instead || undefined}>
                    {swap.instead && (
                      <div>
                        <dt>Instead of</dt>
                        <dd>{swap.instead}</dd>
                      </div>
                    )}
                    <div>
                      <dt>Try</dt>
                      <dd>{swap.try}</dd>
                    </div>
                  </dl>
                  {/\d/.test(text) && <p className="tip-note">Check prices before you go.</p>}
                  <Report text={text} {...report} />
                </li>
              );
            })
          }
        </Group>
      )}
    </>
  );
}

function Price({ price }: { price: string }) {
  return (
    <p className="tip-price">
      <strong>{price}</strong> <span className="tip-note">Check before you go.</span>
    </p>
  );
}

interface GroupProps {
  title: string;
  count: number;
  top?: boolean;
  children: (shown: number) => React.ReactNode;
}

function Group({ title, count, top, children }: GroupProps) {
  const [all, setAll] = useState(false);
  const Title = top ? "h2" : "h3";
  const slug = title.toLowerCase().replace(/ /g, "-");
  return (
    <section className={top ? "mt-10" : "mt-6"} data-testid={`tips-${slug}`}>
      <Title>{title}</Title>
      <ul className="tips">{children(all ? count : FIRST)}</ul>
      {count > FIRST && (
        <button
          type="button"
          className="btn btn-sm mt-3"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          data-testid={`tips-all-${slug}`}
        >
          {all ? "Show fewer" : `Show all ${count}`}
        </button>
      )}
    </section>
  );
}

function Report({
  text,
  tripId,
  destination,
}: {
  text: string;
  tripId: string;
  destination: string;
}) {
  const user = useAuthStore((s) => s.user) as any;
  const { toast } = useToast();
  const [state, setState] = useState<"" | "sending" | "sent">("");
  // A guest's address is made up, so they add their own on the feedback page.
  if (!user?.email || user.isGuest)
    return (
      <Link href="/app/feedback" className="tip-report">
        Report wrong tip
      </Link>
    );
  const send = async () => {
    setState("sending");
    try {
      const res = await apiRequest("POST", "/api/v1/feedback", {
        type: "bug",
        category: "trip-planner",
        subject: `Wrong tip for ${destination}`.slice(0, 120),
        description: text,
        email: user.email,
        tripId,
      });
      if (!res.ok) throw new Error();
      setState("sent");
    } catch {
      setState("");
      toast({
        title: "That report didn't send",
        description: "Try again in a moment.",
        variant: "destructive",
      });
    }
  };
  return state === "sent" ? (
    <p className="tip-report" role="status">
      Reported. Thank you.
    </p>
  ) : (
    <button
      type="button"
      className="tip-report"
      disabled={state === "sending"}
      onClick={send}
      data-testid="tip-report"
    >
      {state ? "Sending" : "Report wrong tip"}
    </button>
  );
}
