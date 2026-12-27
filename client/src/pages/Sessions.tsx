import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Empty, PageHead, Still } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";

interface SessionItem {
  id: string;
  device?: string;
  ip?: string;
  userAgent?: string;
  expiresAt?: string;
  isCurrent?: boolean;
}

/** "Chrome on Windows", or "" when the browser doesn't say. */
export function browserName(agent = ""): string {
  const find = (names: [RegExp, string][]) => names.find(([re]) => re.test(agent))?.[1];
  const browser = find([
    [/Edg/, "Edge"],
    [/OPR|Opera/, "Opera"],
    [/SamsungBrowser/, "Samsung Internet"],
    [/Firefox|FxiOS/, "Firefox"],
    [/Chrome|CriOS/, "Chrome"],
    [/Safari/, "Safari"],
  ]);
  const system = find([
    [/Android/, "Android"],
    [/iPhone/, "iPhone"],
    [/iPad/, "iPad"],
    [/Windows/, "Windows"],
    [/Mac OS/, "Mac"],
    [/Linux/, "Linux"],
  ]);
  return browser && system ? `${browser} on ${system}` : browser || system || "";
}

export default function Sessions() {
  const { toast } = useToast();
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  async function loadSessions() {
    setIsLoading(true);
    setLoadFailed(false);
    try {
      const res = await fetch("/api/v1/auth/sessions", {
        credentials: "include",
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(String(res.status));
      const json = await res.json();
      setSessions(Array.isArray(json) ? json : []);
    } catch {
      // Was a silent failure that rendered "No active sessions."
      setLoadFailed(true);
    } finally {
      setIsLoading(false);
    }
  }

  async function revokeSession(id: string, isCurrent?: boolean) {
    const res = await apiRequest("POST", `/api/v1/auth/sessions/${id}/revoke`);
    if (!res.ok) {
      toast({
        title: "That device is still signed in",
        description: "Try again in a moment.",
        variant: "destructive",
      });
      return;
    }
    if (isCurrent) {
      // Revoking the current session clears the auth cookie server-side —
      // reload so the app picks up the now-logged-out state and redirects
      // to sign-in, instead of leaving the UI showing a session that no
      // longer actually exists.
      window.location.href = "/signin";
      return;
    }
    loadSessions();
  }

  useEffect(() => {
    loadSessions();
  }, []);

  const until = (at: string) =>
    new Date(at).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });

  return (
    <div className="page">
      <Link href="/app/profile" className="link" data-testid="link-back-profile">
        Back to profile
      </Link>
      <div className="split mt-2">
        <PageHead title="Signed-in devices" className="split-stay">
          Don't recognise one? Sign it out, then change your password.
        </PageHead>
        {isLoading ? (
          <Still label="Finding your devices" />
        ) : loadFailed ? (
          <Empty
            title="Your devices didn't load"
            action={
              <Button variant="outline" onClick={loadSessions}>
                Try again
              </Button>
            }
          >
            Nothing was signed out. Check your connection and try again.
          </Empty>
        ) : sessions.length === 0 ? (
          <Empty trail title="No devices">
            Nothing is signed in right now.
          </Empty>
        ) : (
          <ul className="rows">
            {sessions.map((s) => (
              <li
                key={s.id}
                className="flex flex-col items-start gap-4 py-5 sm:flex-row sm:justify-between"
              >
                <div className="min-w-0">
                  <h2 className="flex flex-wrap items-center gap-3">
                    {s.device || browserName(s.userAgent) || "Web browser"}
                    {s.isCurrent && <span className="tag tag-on font-sans">This device</span>}
                  </h2>
                  {s.expiresAt && <p className="mt-2">Signed in until {until(s.expiresAt)}</p>}
                  {s.ip && (
                    <p className="small mt-1 break-words text-muted-foreground">
                      Internet address {s.ip}
                    </p>
                  )}
                </div>
                <Button
                  variant="outline"
                  onClick={() => revokeSession(s.id, s.isCurrent)}
                  data-testid={`button-revoke-${s.id}`}
                >
                  Sign out
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
