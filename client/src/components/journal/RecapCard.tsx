import { Button } from "../ui/button";
import { useToast } from "@/hooks/use-toast";

interface Props {
  recap: {
    title: string;
    summary: string;
    highlights: string[];
    memorableMoment?: string;
    travelTip?: string;
    awards?: Array<{ title: string; icon: string; description: string }>;
    visualVibe?: string;
  };
  destination: string;
}

/** The trip looked back on, set like the poster it started with. */
export function RecapCard({ recap, destination }: Props) {
  const { toast } = useToast();
  const share = async () => {
    const text = `${recap.title}\n${recap.summary}`;
    try {
      if (navigator.share) await navigator.share({ title: `${destination} recap`, text });
      else {
        await navigator.clipboard.writeText(text);
        toast({ title: "Recap copied", description: "Paste it in your group chat." });
      }
    } catch {
      // Closing the share sheet lands here too; nothing to report.
    }
  };

  return (
    <article className="bg-foreground p-5 text-background sm:p-8">
      <h2>{recap.title}</h2>
      <p className="mt-4 max-w-[60ch]">{recap.summary}</p>

      {!!recap.highlights?.length && (
        <ul className="mt-5 max-w-[60ch] list-disc space-y-1 pl-5">
          {recap.highlights.map((h, i) => (
            <li key={i}>{h}</li>
          ))}
        </ul>
      )}

      {!!recap.awards?.length && (
        <ul className="mt-6 grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {recap.awards.map((award, i) => (
            <li key={i} className="border-t-2 border-background pt-3">
              <h3>{award.title}</h3>
              <p>{award.description}</p>
            </li>
          ))}
        </ul>
      )}

      {(recap.memorableMoment || recap.travelTip) && (
        <dl className="mt-6 grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {recap.memorableMoment && (
            <div>
              <dt className="font-semibold">The moment to remember</dt>
              <dd>{recap.memorableMoment}</dd>
            </div>
          )}
          {recap.travelTip && (
            <div>
              <dt className="font-semibold">For next time</dt>
              <dd>{recap.travelTip}</dd>
            </div>
          )}
        </dl>
      )}

      <Button variant="outline" className="mt-6" onClick={() => void share()}>
        Share this recap
      </Button>
    </article>
  );
}
