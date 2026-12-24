import { useState, useEffect, useRef } from "react";
import { ThumbsUp, ThumbsDown } from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { Button } from "../ui/button";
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
  const [pulseKey, setPulseKey] = useState(0);
  const prevVotesRef = useRef(initialVotes);
  const reduceMotion = useReducedMotion();
  const { toast } = useToast();

  useEffect(() => {
    if (prevVotesRef.current !== initialVotes) {
      prevVotesRef.current = initialVotes;
      setPulseKey((k) => k + 1);
    }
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
      setPulseKey((k) => k + 1);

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

      if (newValue !== 0) {
        toast({
          title: newValue > 0 ? "Voted: I'm in" : "Voted: Skip",
        });
      }
    } catch {
      setVotes((prev) => prev - diff);
      setUserVote(userVote);
      toast({
        title: "Voting failed",
        description: "Could not sync your vote.",
        variant: "destructive",
      });
    }
  };

  const formattedVotes = votes > 0 ? `+${votes}` : String(votes);

  return (
    <div className="flex items-center gap-1 shrink-0 rounded border border-border bg-background/70 p-0.5">
      <Button
        variant="ghost"
        size="icon"
        className={`min-h-[44px] min-w-[44px] rounded border transition-colors ${
          userVote === 1
            ? "border-foreground text-foreground bg-muted"
            : "border-transparent text-muted-foreground hover:text-foreground hover:bg-muted"
        }`}
        onClick={() => void handleVote(1)}
        title="Vote up"
        aria-label="Vote up"
        aria-pressed={userVote === 1}
      >
        <ThumbsUp className="h-4 w-4" />
      </Button>
      <motion.span
        key={pulseKey}
        initial={reduceMotion || pulseKey === 0 ? false : { scale: 1.2 }}
        animate={{ scale: 1 }}
        transition={{ duration: 0.2 }}
        data-testid={`vote-count-${activityId}`}
        className={`tabular-nums text-[0.8125rem] font-semibold min-w-[1.75rem] text-center ${
          votes > 0
            ? "text-foreground"
            : votes < 0
              ? "text-foreground"
              : "text-muted-foreground"
        }`}
      >
        {formattedVotes}
      </motion.span>
      <Button
        variant="ghost"
        size="icon"
        className={`min-h-[44px] min-w-[44px] rounded border transition-colors ${
          userVote === -1
            ? "border-foreground text-foreground bg-muted"
            : "border-transparent text-muted-foreground hover:text-foreground hover:bg-muted"
        }`}
        onClick={() => void handleVote(-1)}
        title="Vote down"
        aria-label="Vote down"
        aria-pressed={userVote === -1}
      >
        <ThumbsDown className="h-4 w-4" />
      </Button>
    </div>
  );
}
