import {
  useEffect,
  useState,
  type AnimationEvent,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Score, fitLine } from "@/components/room/RoomParts";
import { asVote, everyoneVoted, tally, type Vote } from "@/lib/votes";
import { useAuthStore } from "@/store";
import { apiRequestJson } from "../../lib/queryClient";
import type { Trip } from "../../types/api.types";
import { useToast } from "../../hooks/use-toast";

interface Props {
  tripId: string;
  dayIndex: number;
  activityId: string;
  title?: string;
  initialVotes?: number;
  initialMyVote?: number;
  signals?: string[];
  /** They can't make it, so they don't vote. */
  out?: boolean;
  /** Voting is over: the count stays, the buttons go. */
  closed?: boolean;
  /** How many people are still going. */
  going?: number;
  /** The saved spot, so the rest of the page can count it. */
  onVoted?: (activity: any) => void;
  /** More buttons for the same row. */
  children?: ReactNode;
}

/** A spot's score and vote buttons: two cells of its `.spot-vote` row. */
export function VibeVoting({
  tripId,
  dayIndex,
  activityId,
  title = "this spot",
  initialVotes = 0,
  initialMyVote,
  signals,
  out,
  closed,
  going = 0,
  onVoted,
  children,
}: Props) {
  const [mine, setMine] = useState<Vote>(asVote(initialMyVote));
  // Counts up on each "in" so the moment replays; 0 means it isn't playing.
  const [moment, setMoment] = useState(0);
  const endMoment = (e: AnimationEvent) => {
    if (e.target === e.currentTarget) setMoment(0);
  };
  const { toast } = useToast();

  useEffect(() => setMine(asVote(initialMyVote)), [initialMyVote]);

  const handleVote = async (value: 1 | -1) => {
    const next: Vote = mine === value ? 0 : value;
    setMine(next);
    setMoment((m) => (next === 1 ? m + 1 : 0));
    try {
      const updated = await apiRequestJson<Trip>("POST", `/api/v1/trips/${tripId}/itinerary/vote`, {
        dayIndex,
        activityId,
        vote: next,
      });
      const saved = updated?.itinerary
        ?.flatMap((d) => d.activities)
        .find((a: any) => a.id === activityId);
      if (saved) onVoted?.(saved);
    } catch {
      setMine(mine);
      setMoment(0);
      toast({
        title: "That vote didn't save",
        description: "Check your connection and tap again.",
        variant: "destructive",
      });
    }
  };

  const me = useAuthStore((state) => state.user?.firstName);
  const cheer = me ? `${me}'s in` : "You're in";
  const spot = { votes: initialVotes, vibeSignals: signals, myVote: initialMyVote };

  return (
    <>
      <div data-testid={`vote-count-${activityId}`} className="spot-score">
        <Score
          {...tally(spot, mine)}
          allVoted={everyoneVoted(spot, mine, asVote(initialMyVote), going)}
        />
      </div>
      {closed ? (
        <div className="spot-more no-print">{children}</div>
      ) : (
        <div className="spot-actions no-print" role="group" aria-label={`Vote on ${title}`}>
          <button
            type="button"
            className="btn"
            onClick={() => void handleVote(1)}
            disabled={out}
            aria-pressed={mine === 1}
            data-testid={`vote-in-${activityId}`}
          >
            I'm in
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => void handleVote(-1)}
            disabled={out}
            aria-pressed={mine === -1}
            data-testid={`vote-skip-${activityId}`}
          >
            Skip
          </button>
          {children}
        </div>
      )}
      {moment > 0 && (
        <div className="im-in" key={moment} aria-hidden="true" onAnimationEnd={endMoment}>
          <span
            style={
              {
                "--fit": `${fitLine(cheer).size}cqi`,
                "--stretch": fitLine(cheer).stretch,
              } as CSSProperties
            }
          >
            {cheer}
          </span>
        </div>
      )}
    </>
  );
}
