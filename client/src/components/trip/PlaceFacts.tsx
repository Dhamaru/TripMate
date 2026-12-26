import type { ReactNode } from "react";
import type { usePlaceFacts } from "@/hooks/usePlaceFacts";
import "./placeFacts.css";

interface PlaceFactsProps {
  facts: Omit<ReturnType<typeof usePlaceFacts>, "sameMoney"> & { sameMoney?: boolean };
  /** The trip's own money. Shown instead of a currency you already use. */
  budget?: ReactNode;
}

/** Weather, money, words and the emergency number, from our own tools. */
export function PlaceFacts({ facts, budget }: PlaceFactsProps) {
  const { weather, language, sos } = facts;
  const money = budget && facts.sameMoney ? "" : facts.money;
  if (!weather && !money && !language && !sos && !budget) return null;
  return (
    <dl className="place-facts" data-testid="place-facts">
      {weather && (
        <div>
          <dt>Weather</dt>
          <dd>{weather}</dd>
        </div>
      )}
      {budget && (
        <div>
          <dt>Budget</dt>
          <dd data-testid="fact-budget">{budget}</dd>
        </div>
      )}
      {money && (
        <div>
          <dt>Money</dt>
          <dd>{money}</dd>
        </div>
      )}
      {sos && (
        <div>
          <dt>Emergency number</dt>
          <dd>
            <a href={`tel:${sos}`}>{sos}</a>
          </dd>
        </div>
      )}
      {language && (
        <div className="place-words">
          <dt>{language.name} is spoken here</dt>
          {language.phrases.map(({ en, local, say }) => (
            <dd key={en}>
              {local}
              <small>
                {en}
                {say && `, say “${say}”`}
              </small>
            </dd>
          ))}
        </div>
      )}
    </dl>
  );
}
