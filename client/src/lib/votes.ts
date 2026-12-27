export type Vote = 1 | -1 | 0;
export const asVote = (v: unknown): Vote => (v === 1 || v === -1 ? v : 0);

/** Whether this person has said they can't make the trip. */
export const isOut = (trip: any, userId?: string): boolean =>
  Boolean(
    trip?.collaborators?.some(
      (c: any) =>
        c.out &&
        (c.isSelf || (userId && String(c.userId?.id || c.userId?._id || c.userId) === userId)),
    ),
  );

/** Everyone else's votes from the server, plus whatever you've just tapped. */
export function countVotes(act: any, mine: Vote) {
  const serverMine = asVote(act.myVote);
  const signals: string[] | null = Array.isArray(act.vibeSignals) ? act.vibeSignals : null;
  const net = act.votes ?? 0;
  // Older trips only stored the net score; that can't be split into in/skip.
  const split = Boolean(signals?.length) || net === 0 || net === serverMine;
  const ups = signals?.length ? signals.filter((s) => s === "High Vibe").length : +(net > 0);
  const downs = signals?.length ? signals.length - ups : +(net < 0);
  return {
    split,
    net: net - serverMine + mine,
    othersIn: Math.max(0, ups - +(serverMine === 1)),
    othersSkip: Math.max(0, downs - +(serverMine === -1)),
  };
}

/** How many are still going: the organiser, and everyone who isn't out. */
export const stillIn = (trip: any): number =>
  1 + (trip?.collaborators ?? []).filter((c: any) => !c.out).length;

/**
 * Whether everyone still going has voted on a spot. Only on what the server
 * has saved, and never on older trips, which can't say how many voted.
 */
export function everyoneVoted(act: any, mine: Vote, saved: Vote, going: number): boolean {
  const { split, othersIn, othersSkip } = countVotes(act, mine);
  return split && going > 1 && mine === saved && othersIn + othersSkip + +(mine !== 0) === going;
}

/**
 * How many are in, and how many are skipping. `net` only ranks spots. Older
 * trips stored nothing but the net score: at least that many are in.
 */
export function tally(act: any, mine: Vote) {
  const { split, net, othersIn, othersSkip } = countVotes(act, mine);
  if (!split) return { net, going: Math.max(0, net), skipping: Math.max(0, -net), atLeast: true };
  return { net, going: othersIn + +(mine === 1), skipping: othersSkip + +(mine === -1) };
}

/** Voting is over: counted by the server, or the time has passed and it's about to be. */
export const isClosed = (trip: any): boolean =>
  Boolean(
    trip?.voting?.closedAt ||
    (trip?.voting?.closesAt && new Date(trip.voting.closesAt).getTime() <= Date.now()),
  );
