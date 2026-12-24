import { useEffect, useState, type AnimationEvent, type CSSProperties } from "react";
import { ThumbsUp, ThumbsDown } from "lucide-react";
import { fitLine } from "@/components/room/RoomParts";
import { useAuthStore } from "@/store";
import { apiRequestJson } from "../../lib/queryClient";
import type { Trip } from "../../types/api.types";
import { useToast } from "../../hooks/use-toast";

interface Props {
  tripId: string;
  dayIndex: number;
  activityId: string;
  initialVotes?: number;
  initialMyVote?: number;
}

export function VibeVoting({
  tripId,
  dayIndex,
  activityId,
  initialVotes = 0,
  initialMyVote,
}: Props) {
  const [votes, setVotes] = useState(initialVotes);
  const [userVote, setUserVote] = useState<number | null>(
    initialMyVote === 1 || initialMyVote === -1 ? initialMyVote : null,
  );
  // Counts up on each "in" so the moment replays; 0 means it isn't playing.
  const [moment, setMoment] = useState(0);
  const endMoment = (e: AnimationEvent) => {
    if (e.target === e.currentTarget) setMoment(0);
  };
  const { toast } = useToast();

  useEffect(() => {
    setVotes(initialVotes);
  }, [initialVotes]);

  useEffect(() => {
    if (initialMyVote !== undefined) {
      const next = initialMyVote === 1 || initialMyVote === -1 ? initialMyVote : null;
      setUserVote(next);
    }
  }, [initialMyVote]);

  const handleVote = async (value: number) => {
    const newValue = userVote === value ? 0 : value;
    const diff = newValue - (userVote || 0);
    const nextUserVote = newValue === 0 ? null : newValue;

    try {
      setVotes((prev) => prev + diff);
      setUserVote(nextUserVote);
      setMoment((m) => (newValue === 1 ? m + 1 : 0));

      const updated = await apiRequestJson<Trip>("POST", `/api/v1/trips/${tripId}/itinerary/vote`, {
        dayIndex,
        activityId,
        vote: newValue,
      });

      const serverActivity = updated?.itinerary
        ?.find((d) => d.dayIndex === dayIndex)
        ?.activities.find((a: any) => a.id === activityId);
      if (typeof serverActivity?.votes === "number") {
        setVotes(serverActivity.votes);
      }
    } catch {
      setVotes((prev) => prev - diff);
      setUserVote(userVote);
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

  return (
    <div className="votes" role="group" aria-label="Your vote">
      <button
        type="button"
        className="btn btn-sm btn-icon"
        onClick={() => void handleVote(1)}
        title="Vote up"
        aria-label="Vote up"
        aria-pressed={userVote === 1}
      >
        <ThumbsUp aria-hidden />
      </button>
      <output data-testid={`vote-count-${activityId}`} aria-live="off">
        {votes > 0 ? `+${votes}` : votes}
      </output>
      <button
        type="button"
        className="btn btn-sm btn-icon"
        onClick={() => void handleVote(-1)}
        title="Vote down"
        aria-label="Vote down"
        aria-pressed={userVote === -1}
      >
        <ThumbsDown aria-hidden />
      </button>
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
    </div>
  );
}
