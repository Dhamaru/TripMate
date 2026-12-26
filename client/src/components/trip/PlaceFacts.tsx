import type { usePlaceFacts } from "@/hooks/usePlaceFacts";
import "./placeFacts.css";

/** Weather, money, words and the emergency number, from our own tools. */
export function PlaceFacts({ facts }: { facts: ReturnType<typeof usePlaceFacts> }) {
  const { weather, money, language, sos } = facts;
  if (!weather && !money && !language && !sos) return null;
  return (
    <dl className="place-facts" data-testid="place-facts">
      {weather && (
        <div>
          <dt>Weather</dt>
          <dd>{weather}</dd>
        </div>
      )}
      {money && (
        <div>
          <dt>Money</dt>
          <dd>{money}</dd>
        </div>
      )}
      {language && (
        <div>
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
      {sos && (
        <div>
          <dt>Emergency number</dt>
          <dd>
            <a href={`tel:${sos}`}>{sos}</a>
          </dd>
        </div>
      )}
    </dl>
  );
}
