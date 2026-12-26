import { useRef, useState } from "react";

const MISSING = "Tick both boxes to go on.";

/**
 * "I'm 18 or over", and the terms and privacy policy. Ask `check()` before
 * letting someone in: when a box is empty it says so and moves there.
 */
export function useConsent() {
  const [over18, setOver18] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [missing, setMissing] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const second = useRef<HTMLInputElement>(null);
  const given = over18 && agreed;
  const check = () => {
    setMissing(!given);
    if (!given) (over18 ? second : first).current?.focus();
    return given;
  };
  const props = { over18, setOver18, agreed, setAgreed, missing: missing && !given, first, second };
  return { given, check, props };
}

export function ConsentBoxes({
  hint,
  ...c
}: ReturnType<typeof useConsent>["props"] & { hint?: string }) {
  const describe = c.missing ? { "aria-invalid": true, "aria-describedby": "consent-error" } : {};
  return (
    <fieldset className="consent" data-testid="consent">
      <legend className="sr-only">Before you go on</legend>
      {hint && <p>{hint}</p>}
      <label>
        <input
          ref={c.first}
          type="checkbox"
          checked={c.over18}
          onChange={(e) => c.setOver18(e.target.checked)}
          data-testid="consent-age"
          {...describe}
        />
        <span>I'm 18 or over</span>
      </label>
      <label>
        <input
          ref={c.second}
          type="checkbox"
          checked={c.agreed}
          onChange={(e) => c.setAgreed(e.target.checked)}
          data-testid="consent-terms"
          {...describe}
        />
        {/* New tabs, so what they typed here stays. */}
        <span>
          I agree to the{" "}
          <a href="/terms" target="_blank" rel="noreferrer">
            terms
          </a>{" "}
          and{" "}
          <a href="/privacy" target="_blank" rel="noreferrer">
            privacy policy
          </a>
        </span>
      </label>
      {c.missing && (
        <p id="consent-error" role="alert" className="consent-error">
          {MISSING}
        </p>
      )}
    </fieldset>
  );
}
