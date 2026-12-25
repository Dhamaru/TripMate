import { TripModel } from "@shared/schema";

/**
 * Takes one person's votes off a trip (or every trip) and recounts. Take them
 * off the trip's member list first, so they can't vote again in between.
 */
export async function removeVotes(userId: string, tripId?: string): Promise<void> {
  const voteKey = Buffer.from(userId).toString("base64url");
  const hasVote = { [`itinerary.activities.userVotes.${voteKey}`]: { $exists: true } };
  const ids = await TripModel.find({ ...(tripId ? { _id: tripId } : {}), ...hasVote }).distinct(
    "_id",
  );
  for (const _id of ids) await removeFromTrip(String(_id), voteKey);
}

async function removeFromTrip(_id: string, voteKey: string): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const trip = await TripModel.findById(_id).select("itinerary updatedAt").lean();
    if (!trip) return;
    const seen = trip.updatedAt ?? null; // null also matches a record without one
    const itinerary = ((trip.itinerary ?? []) as any[]).map((day) => ({
      ...day,
      activities: (day?.activities ?? []).map((act: any) => {
        if (!act?.userVotes || !Object.hasOwn(act.userVotes, voteKey)) return act;
        const userVotes = Object.fromEntries(
          Object.entries(act.userVotes).filter(([k, v]) => k !== voteKey && (v === 1 || v === -1)),
        );
        const up = Object.values(userVotes).filter((v) => v === 1).length;
        const down = Object.values(userVotes).length - up;
        return {
          ...act,
          userVotes,
          votes: up - down,
          vibeSignals: [...Array(up).fill("High Vibe"), ...Array(down).fill("Low Vibe")],
        };
      }),
    }));
    // Only lands if nobody else wrote since the read, so a friend's vote is
    // never lost. One millisecond marks the change for other writers without
    // counting as activity on the trip.
    const saved = await TripModel.updateOne(
      { _id, updatedAt: seen as any },
      { $set: { itinerary, updatedAt: new Date((seen ? new Date(seen).getTime() : 0) + 1) } },
      { timestamps: false },
    );
    if (saved.matchedCount) return;
  }
  throw new Error("Votes couldn't be removed: the trip kept changing");
}
