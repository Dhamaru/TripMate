import { PageHead } from "@/components/page/PageParts";
import { TOOLS, ToolList } from "@/components/page/ToolList";

const EVERYTHING = [
  { title: "Planner", description: "Start a trip, alone or with Atlas", href: "/app/planner" },
  { title: "Journal", description: "Photos and notes by day", href: "/app/journal" },
  ...TOOLS,
];

export default function Features() {
  return (
    <div className="page">
      <PageHead title="Everything in TripMate">Pick what you need right now.</PageHead>
      <ToolList items={EVERYTHING} />
    </div>
  );
}
