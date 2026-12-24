import { Link } from "wouter";
import { CloudSun, DollarSign, Languages, Siren, ListChecks, Map, ArrowRight } from "lucide-react";

const TOOLS = [
  {
    title: "Packing List",
    description: "Smart checklists for your trips",
    icon: ListChecks,
    href: "/app/packing",
    tint: "icon-tint-blue",
    num: "01",
  },
  {
    title: "Currency Converter",
    description: "Real-time exchange rates",
    icon: DollarSign,
    href: "/app/currency",
    tint: "icon-tint-green",
    num: "02",
  },
  {
    title: "Weather Forecast",
    description: "7-day forecasts for any destination",
    icon: CloudSun,
    href: "/app/weather",
    tint: "icon-tint-amber",
    num: "03",
  },
  {
    title: "Translator",
    description: "Translate text and voice",
    icon: Languages,
    href: "/app/translate",
    tint: "icon-tint-blue",
    num: "04",
  },
  {
    title: "Offline Maps",
    description: "Download maps for offline use",
    icon: Map,
    href: "/app/maps",
    tint: "icon-tint-amber",
    num: "05",
  },
  {
    title: "Emergency Info",
    description: "Local emergency numbers & services",
    icon: Siren,
    href: "/app/emergency",
    tint: "icon-tint-red",
    num: "06",
  },
];

export default function Tools() {
  return (
    <div className="space-y-8">
      {/* ── Header ─────────────────────────────────────── */}
      <div className="">
        <p className="label-xs text-muted-foreground mb-1">Utilities</p>
        <h1 className="font-display text-4xl font-bold text-foreground leading-tight">
          Travel
          <br />
          <span className="italic font-normal text-muted-foreground">Tools</span>
        </h1>
      </div>

      {/* ── Tool list ──────────────────────────────────── */}
      <div className="space-y-2 ">
        {TOOLS.map((tool) => (
          <Link key={tool.title} href={tool.href}>
            <div className="bg-card rounded border border-border px-5 py-4 flex items-center gap-5 cursor-pointer group transition-all">
              {/* Number */}
              <span
                aria-hidden="true"
                className="stat-display text-2xl text-muted-foreground/30 group-hover:text-foreground transition-colors w-8 flex-shrink-0 leading-none select-none"
              >
                {tool.num}
              </span>

              {/* Icon */}
              <div
                className={`w-10 h-10 rounded flex items-center justify-center flex-shrink-0 ${tool.tint} transition-transform duration-200`}
              >
                <tool.icon className="w-5 h-5" />
              </div>

              {/* Text */}
              <div className="flex-1 min-w-0">
                <h3 className="text-[14px] font-semibold text-foreground ">
                  {tool.title}
                </h3>
                <p className="text-muted-foreground text-[0.8125rem] mt-0.5 ">
                  {tool.description}
                </p>
              </div>

              {/* Arrow */}
              <ArrowRight className="w-4 h-4 text-muted-foreground group-hover:text-foreground group-hover:translate-x-1 transition-all duration-150 flex-shrink-0" />
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
