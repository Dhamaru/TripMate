// Task 8 — Atlas day-level optimization button

import { useAgentStore } from "../../store";
import type { Activity } from "../../types/api.types";

interface Props {
  dayIndex: number;
  destination: string;
  activities: Activity[];
  tripId: string;
}

export function AtlasDayButton({ dayIndex, destination, activities, tripId }: Props) {
  const { toggleChat, setContext, sendMessage } = useAgentStore();

  const handleClick = () => {
    setContext({ currentTripId: tripId, currentPage: "trip-detail" });
    toggleChat();
    const activityList = activities.map((a) => a.placeName).join(", ");
    void sendMessage(
      `Help me optimize Day ${dayIndex + 1} in ${destination}. Current activities: ${activityList}`,
    );
  };

  return (
    <button
      type="button"
      className="btn btn-sm"
      onClick={handleClick}
      aria-label={`Ask Atlas to improve day ${dayIndex + 1}`}
    >
      Ask Atlas to improve this day
    </button>
  );
}
