import { TripModel } from "@shared/schema";

/** How a person's votes are filed: ids can be emails, and a "." means nesting in Mongo. */
export const voteKeyOf = (userId: unknown) => Buffer.from(String(userId)).toString("base64url");

type Votes = Record<string, 1 | -1>;

/** A stop without its votes. toggleVote looks after those. */
export function withoutVotes<T extends object>(stop: T): T {
  const { votes, vibeSignals, userVotes, myVote, ...rest } = stop as any;
  return rest;
}

/**
 * The saved form of a spot's votes. Everyone's vote is kept; only people who
 * are going count in the score.
 */
export function countedVotes(votes: Record<string, unknown> | undefined, collaborators: any) {
  const userVotes = Object.fromEntries(
    Object.entries(votes ?? {}).filter(([, v]) => v === 1 || v === -1),
  ) as Votes;
  const out = new Set(
    ((collaborators ?? []) as any[]).filter((c) => c.out).map((c) => voteKeyOf(c.userId)),
  );
  const counted = Object.entries(userVotes).filter(([key]) => !out.has(key));
  const up = counted.filter(([, v]) => v === 1).length;
  const down = counted.length - up;
  return {
    userVotes,
    votes: up - down,
    vibeSignals: [...Array(up).fill("High Vibe"), ...Array(down).fill("Low Vibe")] as string[],
  };
}

/**
 * Takes one person's votes off a trip (or every trip) and recounts. Take them
 * off the trip's member list first, so they can't vote again in between.
 */
export async function removeVotes(userId: string, tripId?: string): Promise<void> {
  const voteKey = voteKeyOf(userId);
  const hasVote = {
    $or: ["itinerary.activities", "voting.skipped.activity"].map((at) => ({
      [`${at}.userVotes.${voteKey}`]: { $exists: true },
    })),
  };
  const ids = await TripModel.find({ ...(tripId ? { _id: tripId } : {}), ...hasVote }).distinct(
    "_id",
  );
  for (const _id of ids) {
    await changeMember(String(_id), voteKey, (trip) => ({
      collaborators: trip.collaborators,
      keepVotes: false,
    }));
  }
}

/**
 * Marks someone out, or back in, and recounts the spots they voted on in the
 * same write. False when nothing changed, null when they aren't on the trip.
 */
export function setMemberOut(tripId: string, userId: string, out: boolean) {
  return changeMember(tripId, voteKeyOf(userId), (trip) => {
    const member = trip.collaborators?.find((c: any) => String(c.userId) === userId);
    if (!member) return null;
    if (Boolean(member.out) === out) return false;
    return {
      collaborators: trip.collaborators.map((c: any) => (c === member ? { ...c, out } : c)),
      keepVotes: true,
    };
  });
}

/**
 * A guest signed in to their own account: it takes over their place and votes in
 * one write. If the account is on the trip already, that place and those votes
 * win and the guest's fill the gaps. Returns the trips that changed.
 */
export async function moveGuest(guestId: string, accountId: string): Promise<string[]> {
  const ids = (await TripModel.find({ "collaborators.userId": guestId }).distinct("_id")).map(
    String,
  );
  for (const id of ids) {
    await changeMember(id, voteKeyOf(guestId), (trip) => {
      const members = trip.collaborators ?? [];
      const already =
        String(trip.userId) === accountId ||
        members.some((c: any) => String(c.userId) === accountId);
      return {
        collaborators: already
          ? members.filter((c: any) => String(c.userId) !== guestId)
          : members.map((c: any) =>
              String(c.userId) === guestId ? { ...c, userId: accountId } : c,
            ),
        keepVotes: true,
        moveTo: voteKeyOf(accountId),
      };
    });
  }
  // Trips they left as this guest, they left as this account too.
  await TripModel.updateMany(
    { "left.userId": guestId },
    { $set: { "left.$[l].userId": accountId } },
    { arrayFilters: [{ "l.userId": guestId }], timestamps: false },
  );
  return ids;
}

type Change = { collaborators: any[]; keepVotes: boolean; moveTo?: string };

async function changeMember<T extends false | null = never>(
  _id: string,
  voteKey: string,
  change: (trip: any) => Change | T,
): Promise<true | T | null> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const trip: any = await TripModel.findById(_id)
      .select("userId itinerary collaborators voting updatedAt")
      .lean();
    if (!trip) return null;
    const next = change(trip);
    if (!next) return next;
    const seen = trip.updatedAt ?? null; // null also matches a record without one
    const recount = (act: any) => {
      if (!act?.userVotes || !Object.hasOwn(act.userVotes, voteKey)) return act;
      const { [voteKey]: theirs, ...others } = act.userVotes;
      const kept = next.moveTo
        ? { [next.moveTo]: theirs, ...others }
        : next.keepVotes
          ? act.userVotes
          : others;
      return { ...act, ...countedVotes(kept, next.collaborators) };
    };
    const itinerary = ((trip.itinerary ?? []) as any[]).map((day) => ({
      ...day,
      activities: (day?.activities ?? []).map(recount),
    }));
    const skipped = trip.voting?.skipped?.map((s: any) => ({
      ...s,
      activity: recount(s.activity),
    }));
    // Only lands if nobody else wrote since the read, so a friend's vote is
    // never lost. One millisecond marks the change for other writers without
    // counting as activity on the trip.
    const saved = await TripModel.updateOne(
      { _id, updatedAt: seen },
      {
        $set: {
          itinerary,
          ...(skipped ? { "voting.skipped": skipped } : {}),
          ...(next.keepVotes ? { collaborators: next.collaborators } : {}),
          updatedAt: new Date((seen ? new Date(seen).getTime() : 0) + 1),
        },
      },
      { timestamps: false },
    );
    if (saved.matchedCount) return true;
  }
  throw new Error("Votes couldn't be recounted: the trip kept changing");
}
