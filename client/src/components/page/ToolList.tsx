import { Link } from "wouter";
import "@/components/tools.css";

export const TOOLS = [
  {
    title: "Packing",
    description: "A checklist for each trip, sorted by kind",
    href: "/app/packing",
  },
  { title: "Currency", description: "What a price is in your own money", href: "/app/currency" },
  { title: "Weather", description: "The week ahead, wherever you're going", href: "/app/weather" },
  {
    title: "Translate",
    description: "Say it in their language, and read the reply",
    href: "/app/translate",
  },
  { title: "Maps", description: "Save an area now, use it without signal", href: "/app/maps" },
  {
    title: "Emergency",
    description: "Who to call, and the nearest hospital",
    href: "/app/emergency",
  },
];

/** Every tool by name, as large as a destination. */
export function ToolList({ items }: { items: typeof TOOLS }) {
  return (
    <ul className="tool-list">
      {items.map((t) => (
        <li key={t.href}>
          <Link href={t.href}>
            <strong>{t.title}</strong>
            <span>{t.description}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
