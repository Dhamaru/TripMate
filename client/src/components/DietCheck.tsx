import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";
import { dietSearch, dietWarning, stopAt } from "@shared/dietCheck";

interface DietCheckProps {
  stop: any;
  destination?: string;
  /** Left out for people who can't change the plan: they only see the warning. */
  onReplace?: (stop: ReturnType<typeof stopAt>) => void;
  onFine?: () => void;
  busy?: boolean;
}

/** "Check: may not have vegan food", with a search that only runs when asked. */
export function DietCheck({ stop, destination, onReplace, onFine, busy }: DietCheckProps) {
  const [places, setPlaces] = useState<any[] | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const needs: string[] = Array.isArray(stop.dietCheck) ? stop.dietCheck : [];
  if (!needs.length) return null;
  const what = dietSearch(needs);

  const find = async () => {
    setState("loading");
    const area = stop.address || stop.location || "";
    const near =
      destination && !area.toLowerCase().includes(destination.split(",")[0].toLowerCase())
        ? [area, destination].filter(Boolean).join(", ")
        : area;
    const params = new URLSearchParams({
      query: `${what} restaurants near ${near}`,
      pageSize: "6",
    });
    if (stop.lat != null && stop.lon != null) {
      params.set("lat", String(stop.lat));
      params.set("lon", String(stop.lon));
    }
    try {
      const res = await apiRequest("GET", `/api/v1/places/search?${params}`);
      if (!res.ok) throw new Error(String(res.status));
      const { items } = await res.json();
      const here = `${stop.title} ${stop.placeName}`.toLowerCase();
      setPlaces((items || []).filter((p: any) => p.name && !here.includes(p.name.toLowerCase())));
      setState("idle");
    } catch {
      setState("failed");
    }
  };

  return (
    <div className="diet-check" data-testid={`diet-check-${stop.id}`}>
      <p className="diet-warning">
        <TriangleAlert aria-hidden />
        {dietWarning(needs)}
      </p>
      {onReplace && (
        <div className="no-print">
          <div role="status">
            {state === "failed" && <p>The search didn't work. Try again in a moment.</p>}
            {places?.length === 0 && (
              <p>Nothing came up nearby. You can keep this stop, or change it later.</p>
            )}
            {places && places.length > 0 && (
              <p>Results for "{what} restaurants". Ask the place before you go.</p>
            )}
          </div>
          {places && places.length > 0 && (
            <ul>
              {places.map((p) => (
                <li key={p.id || p.name}>
                  <div>
                    <strong>{p.name}</strong>
                    {p.address && <span>{p.address}</span>}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    aria-label={`Use ${p.name} instead`}
                    onClick={() => onReplace(stopAt(stop, p))}
                    data-testid="button-diet-pick"
                  >
                    Use this
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="diet-actions">
            {!places && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || state === "loading"}
                onClick={find}
                data-testid={`button-diet-find-${stop.id}`}
              >
                {state === "loading" ? "Searching" : `Find ${what} places nearby`}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={onFine}
              data-testid={`button-diet-fine-${stop.id}`}
            >
              It's fine
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
