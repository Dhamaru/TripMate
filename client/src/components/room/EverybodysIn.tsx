interface EverybodysInProps {
  /** People who have joined, counting the visitor once they have. */
  joined: number;
  groupSize: number;
  /** Whether the visitor is one of them. */
  youreIn: boolean;
}

/** How many are in. "Everybody's in" only once that's true, the visitor included. */
export function EverybodysIn({ joined, groupSize, youreIn }: EverybodysInProps) {
  const known = groupSize > 1 && joined <= groupSize;
  return (
    <h2 className="everybody" role="status" data-testid="everybodys-in">
      {youreIn && groupSize > 1 && joined >= groupSize
        ? "Everybody's in"
        : `${joined}${known ? ` of ${groupSize}` : ""} ${joined === 1 && !known ? "is" : "are"} in`}
    </h2>
  );
}
