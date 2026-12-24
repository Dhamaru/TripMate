import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Sun, Moon } from "lucide-react";
import PresenceBubbles from "@/components/collaboration/PresenceBubbles";
import { VibeVoting } from "@/components/itinerary/VibeVoting";
import { useTheme } from "@/components/layout/ThemeProvider";
import type { PresenceMember } from "@/hooks/usePresence";
import type { Trip } from "@/types/api.types";

interface GuestRoomViewProps {
  trip: Trip;
  presenceMembers: PresenceMember[];
}

function sortByTime<T extends { time?: string }>(activities: T[]): T[] {
  return [...activities].sort((a, b) => (a.time || "99:99").localeCompare(b.time || "99:99"));
}

export function GuestRoomView({ trip, presenceMembers }: GuestRoomViewProps) {
  const days = Array.isArray(trip.itinerary) ? trip.itinerary : [];
  const [selectedDayIdx, setSelectedDayIdx] = useState(0);
  const [localVotes, setLocalVotes] = useState<Record<string, number | null>>({});
  const { theme, setTheme } = useTheme();
  const reduceMotion = useReducedMotion();

  const currentDay = days[selectedDayIdx] || days[0];
  const dayIndex = currentDay?.dayIndex ?? selectedDayIdx;
  const activities = sortByTime(currentDay?.activities || []);

  return (
    <div
      className="min-h-screen bg-[hsl(var(--background))] text-[hsl(var(--foreground))] font-sans-clean"
      data-testid="guest-room-view"
    >
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10">
        {/* Top bar on 390px, left column on 1440px */}
        <div className="lg:grid lg:grid-cols-[300px_1fr] lg:gap-12 lg:items-start">
          <header className="mb-6 lg:mb-0 lg:sticky lg:top-8 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h1 className="font-display text-3xl sm:text-4xl font-bold leading-tight">
                  {trip.destination}
                </h1>
                <p className="font-mono-data text-xs text-[hsl(var(--muted-foreground))] mt-1">
                  {trip.days} {Number(trip.days) === 1 ? "day" : "days"}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <PresenceBubbles members={presenceMembers} showLabel={false} />
                <button
                  type="button"
                  onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))] transition-colors"
                  aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                >
                  {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {days.length > 0 && (
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Trip days">
                {days.map((d, idx) => {
                  const active = idx === selectedDayIdx;
                  return (
                    <button
                      key={d.dayIndex ?? idx}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSelectedDayIdx(idx)}
                      className={`min-h-[44px] px-4 rounded-xl text-xs font-mono-data font-semibold transition-colors ${
                        active
                          ? "bg-[#163F73] text-white"
                          : "border border-[hsl(var(--border))] text-[hsl(var(--foreground))] hover:border-[#163F73]"
                      }`}
                    >
                      Day {d.day ?? (d.dayIndex != null ? d.dayIndex + 1 : idx + 1)}
                    </button>
                  );
                })}
              </div>
            )}
          </header>

          {/* Ticket Stack */}
          <section className="space-y-4" aria-label="Spots to vote on">
            {activities.length === 0 ? (
              <div className="rounded-2xl bg-[#fbf6ea] text-[#16283f] border border-[#d6ccb4] p-6 text-center">
                <p className="text-sm font-medium text-[#16283f]/75">
                  No spots on Day {currentDay?.day ?? selectedDayIdx + 1} yet.
                </p>
              </div>
            ) : (
              activities.map((act: any) => {
                const actId = String(act.id);
                const effectiveVote =
                  actId in localVotes
                    ? localVotes[actId]
                    : act.myVote === 1 || act.myVote === -1
                      ? act.myVote
                      : null;

                return (
                  <article
                    key={actId}
                    className="relative rounded-2xl bg-[#fbf6ea] text-[#16283f] border border-[#d6ccb4] p-4 sm:p-5 shadow-sm"
                    data-testid={`ticket-${actId}`}
                  >
                    <div className="flex items-start justify-between gap-3 pb-3">
                      <div className="flex items-baseline gap-3 min-w-0">
                        {act.time && (
                          <span className="font-mono-data text-xs font-semibold text-[#16283f]/70 shrink-0">
                            {act.time}
                          </span>
                        )}
                        <h2 className="font-sans-clean text-base font-semibold text-[#16283f] leading-snug">
                          {act.title || act.placeName}
                        </h2>
                      </div>

                      {effectiveVote !== null && effectiveVote !== 0 && (
                        <motion.span
                          key={`${actId}-${effectiveVote}`}
                          initial={reduceMotion ? false : { scale: 1.35, opacity: 0 }}
                          animate={{ scale: 1, opacity: 0.92 }}
                          transition={{ duration: 0.16, ease: "easeOut" }}
                          className={`stamp text-[10px] shrink-0 ${
                            effectiveVote === 1 ? "text-[#2f6f4e]" : "text-[#b3261e]"
                          }`}
                        >
                          {effectiveVote === 1 ? "IN" : "SKIP"}
                        </motion.span>
                      )}
                    </div>

                    <div className="border-t-2 border-dashed border-[#c9bfa9]" />

                    <VibeVoting
                      tripId={String(trip.id)}
                      dayIndex={dayIndex}
                      activityId={actId}
                      initialVotes={act.votes ?? 0}
                      initialMyVote={act.myVote}
                      variant="ticket"
                      onVoteChange={(v) => setLocalVotes((prev) => ({ ...prev, [actId]: v }))}
                    />
                  </article>
                );
              })
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
