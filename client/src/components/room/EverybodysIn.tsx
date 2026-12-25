const LETTERS = Array.from("Everybody\u2019s in").filter((ch) => /[a-z]/i.test(ch));

/** How many of the letters are solid. All of them only when the whole group is in. */
export function solidLetters(joined: number, groupSize: number): number {
  const all = LETTERS.length;
  // Without a group to count towards, a letter each, and never the full line.
  if (!(groupSize > 1)) return Math.min(joined, all - 1);
  return Math.floor((all * Math.min(joined, groupSize)) / groupSize);
}

interface EverybodysInProps {
  /** People who have joined, counting the visitor once they have. */
  joined: number;
  groupSize: number;
  /** The visitor: about to join, being let in, or in. */
  you: "out" | "joining" | "in";
}

/**
 * "Everybody's in" in outline. It turns solid as people join, and the dot of
 * the i is the visitor. It's only said in words once it's true.
 */
export function EverybodysIn({ joined, groupSize, you }: EverybodysInProps) {
  const solid = solidLetters(joined, groupSize);
  const known = groupSize > 1 && joined <= groupSize;
  let n = 0;
  const letter = (ch: string) => {
    const className = /[a-z]/i.test(ch) ? (n++ < solid ? "is-in" : "") : solid >= 9 ? "is-in" : "";
    return ch === "i" ? (
      <span key="i" className={`everybody-i ${className}`}>
        {"\u0131"}
        <i className={you === "out" ? "" : "is-in"} data-testid="everybody-dot" />
      </span>
    ) : (
      <span key={`${ch}${n}`} className={className}>
        {ch}
      </span>
    );
  };
  return (
    <div className="everybody" data-testid="everybodys-in">
      <p className="everybody-word" aria-hidden="true">
        {Array.from("Everybody\u2019s in").map((ch) => (ch === " " ? " " : letter(ch)))}
      </p>
      <p role="status">
        {you === "in" && groupSize > 1 && joined >= groupSize
          ? "Everybody's in"
          : `${joined}${known ? ` of ${groupSize}` : ""} ${joined === 1 ? "is" : "are"} in`}
      </p>
    </div>
  );
}
