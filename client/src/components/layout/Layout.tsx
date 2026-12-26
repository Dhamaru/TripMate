import React, { useEffect, useState } from "react";
import { useLocation, Link } from "wouter";
import { Book, ChevronDown, Compass, Grid2X2, Home, Moon, Sun, X } from "lucide-react";
import { TripMateLogo } from "@/components/TripMateLogo";
import { AtlasTriggerButton } from "@/components/agent/AtlasTriggerButton";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NotificationBell } from "@/components/NotificationBell";
import { useAuthStore } from "@/store";
import { useTheme } from "./ThemeProvider";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { usePwaInstall } from "@/hooks/usePwaInstall";
import { cn } from "@/lib/utils";
import "./layout.css";

const TOOLS = [
  { label: "Packing list", href: "/app/packing" },
  { label: "Maps", href: "/app/maps" },
  { label: "Weather", href: "/app/weather" },
  { label: "Currency", href: "/app/currency" },
  { label: "Translate", href: "/app/translate" },
  { label: "Emergency numbers", href: "/app/emergency" },
];
const FEEDBACK = { label: "Feedback", href: "/app/feedback" };

const PAGES = [
  { label: "Home", icon: Home, href: "/app/home" },
  { label: "Trips", icon: Compass, href: "/app/trips" },
  { label: "Journal", icon: Book, href: "/app/journal" },
];

// These lay out their own full width (a stage beside a scrolling column, or a map).
const WIDE = /^\/app\/(home|planner|maps|trips\/[^/]+)$/;

interface LayoutProps {
  children: React.ReactNode;
  /** No header or tab bar: friends who only vote get the room by itself. */
  bare?: boolean;
}

export default function Layout({ children, bare }: LayoutProps) {
  const [location] = useLocation();
  const { user } = useAuthStore();
  const { theme, setTheme } = useTheme();
  const isOnline = useOnlineStatus();
  const { canInstall, promptInstall } = usePwaInstall();
  const [toolsOpen, setToolsOpen] = useState(false);

  const at = (href: string) => location === href || location.startsWith(href + "/");
  const onTool = TOOLS.some((t) => at(t.href)) || at("/app/tools") || at(FEEDBACK.href);

  useEffect(() => {
    setToolsOpen(false);
    window.scrollTo(0, 0);
  }, [location]);

  useEffect(() => {
    if (!toolsOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setToolsOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toolsOpen]);

  // Browsers focus the first link on launch, which painted the skip link over
  // the logo. Show it only once someone is really using the keyboard.
  const [tabbed, setTabbed] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Tab" && setTabbed(true);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if ((user as any)?.isRoomGuest) {
    return (
      <main id="main-content" className="min-h-screen">
        {children}
      </main>
    );
  }

  const face = (
    <Avatar className="h-9 w-9">
      <AvatarImage src={user?.profileImageUrl} alt="" />
      <AvatarFallback>{user?.firstName?.[0]?.toUpperCase() || "U"}</AvatarFallback>
    </Avatar>
  );

  return (
    <div className={cn("shell", bare && "shell-bare")}>
      {tabbed && (
        <a href="#main-content" className="skip btn">
          Skip to content
        </a>
      )}

      {!bare && (
        <header className="shell-top">
          <div className="shell-bar">
            <Link href="/app/home" className="shell-mark" aria-label="TripMate home">
              <TripMateLogo className="font-display text-[1.75rem] leading-none" />
            </Link>

            <nav className="shell-links" aria-label="Main">
              {PAGES.map((p) => (
                <Link key={p.href} href={p.href} aria-current={at(p.href) ? "page" : undefined}>
                  {p.label}
                </Link>
              ))}
              <DropdownMenu>
                <DropdownMenuTrigger aria-current={onTool ? "page" : undefined}>
                  Tools <ChevronDown aria-hidden className="h-4 w-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-60">
                  {[...TOOLS, FEEDBACK].map((t) => (
                    <DropdownMenuItem key={t.href} asChild>
                      <Link href={t.href}>{t.label}</Link>
                    </DropdownMenuItem>
                  ))}
                  {canInstall && (
                    <DropdownMenuItem onSelect={promptInstall}>Install the app</DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </nav>

            <div className="shell-tools">
              <AtlasTriggerButton />
              <button
                type="button"
                className="btn btn-ghost btn-sm btn-icon"
                onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
                aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              >
                {theme === "dark" ? <Sun aria-hidden /> : <Moon aria-hidden />}
              </button>
              <NotificationBell />
              <Link href="/app/profile" className="shell-me" aria-label="Your profile">
                {user?.isGuest && <span className="tag">Guest</span>}
                {face}
              </Link>
            </div>
          </div>
          {!isOnline && (
            <p className="shell-offline" role="status">
              You're offline. You can read what's saved here; changes need a connection.
            </p>
          )}
        </header>
      )}

      <main
        id="main-content"
        tabIndex={-1}
        className={cn("shell-main", !WIDE.test(location) && "page")}
      >
        {children}
      </main>

      {toolsOpen && (
        <div className="sheet-wrap" onClick={() => setToolsOpen(false)}>
          <nav className="sheet" aria-label="Tools" onClick={(e) => e.stopPropagation()}>
            <header>
              <h2>Tools</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setToolsOpen(false)}
                aria-label="Close tools"
              >
                <X aria-hidden />
              </button>
            </header>
            <ul>
              {[...TOOLS, FEEDBACK].map((t) => (
                <li key={t.href}>
                  <Link href={t.href} aria-current={at(t.href) ? "page" : undefined}>
                    {t.label}
                  </Link>
                </li>
              ))}
              {canInstall && (
                <li>
                  <button type="button" onClick={promptInstall}>
                    Install the app
                  </button>
                </li>
              )}
            </ul>
          </nav>
        </div>
      )}

      {!bare && (
        <nav className="tabbar" aria-label="Main">
          {PAGES.map((p) => (
            <Link key={p.href} href={p.href} aria-current={at(p.href) ? "page" : undefined}>
              <p.icon aria-hidden />
              {p.label}
            </Link>
          ))}
          <button
            type="button"
            onClick={() => setToolsOpen((v) => !v)}
            aria-expanded={toolsOpen}
            aria-current={onTool ? "page" : undefined}
          >
            <Grid2X2 aria-hidden />
            Tools
          </button>
          <Link href="/app/profile" aria-current={at("/app/profile") ? "page" : undefined}>
            <span className="tabbar-me">{user?.firstName?.[0]?.toUpperCase() || "U"}</span>
            {user?.isGuest ? "Guest" : "Me"}
          </Link>
        </nav>
      )}
    </div>
  );
}
