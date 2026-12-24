export type Vote = 1 | -1 | 0;
export const asVote = (v: unknown): Vote => (v === 1 || v === -1 ? v : 0);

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

/** Net score for a spot, and the words behind it when the trip stored them. */
export function tally(act: any, mine: Vote) {
  const { split, net, othersIn, othersSkip } = countVotes(act, mine);
  const going = othersIn + +(mine === 1);
  const skipping = othersSkip + +(mine === -1);
  const words = [going && `${going} in`, skipping && `${skipping} skipping`].filter(Boolean);
  return { net, voted: !split || words.length > 0, words: split ? words.join(", ") : "" };
}
