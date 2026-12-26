import { TripMateLogo } from "@/components/TripMateLogo";
import { forwardRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { LoaderCircle } from "lucide-react";
import { Room, Stage, ThemeToggle, tripDates } from "@/components/room/RoomParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useGuestRoom } from "@/hooks/useGuestRoom";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useTripPhoto } from "@/lib/tripPhoto";
import { useAuthStore } from "@/store";
import "./auth.css";

const STAGE: Record<string, { place: string; line: string }> = {
  "/signup": { place: "Jaipur", line: "Name a place and start planning, on your own or together." },
  "/forgot-password": { place: "Goa", line: "Your trips will wait. Let's get you back in." },
  "/reset-password": { place: "Goa", line: "One new password and you're back on the trip." },
};
const SIGN_IN = { place: "Manali", line: "Your trips are where you left them." };

/**
 * Destination on the left, form on the right. A place named on the way in goes up
 * instead, and a trip guest sees the trip they're on.
 */
export default function AuthLayout({ children }: { children: ReactNode }) {
  const [path] = useLocation();
  const { place, line } = STAGE[path] ?? SIGN_IN;
  const params = new URLSearchParams(window.location.search);
  const chosen = params.get("destination")?.trim();
  const guest = useAuthStore((s) => Boolean(s.user?.isRoomGuest));
  const { room, isLoading } = useGuestRoom({
    id: params.get("returnTo")?.match(/^\/app\/trips\/([^/?]+)/)?.[1],
    enabled: guest,
  });
  const image = useTripPhoto(room?.destination, room);
  const top = (
    <>
      <Link href="/" className="room-wordmark inline-flex min-h-[44px] items-center">
        <TripMateLogo />
      </Link>
      <ThemeToggle />
    </>
  );
  return (
    <Room>
      {guest && isLoading ? (
        // Nobody else's city while their own trip is on its way.
        <header className="stage stage-compact">
          <div className="stage-top">{top}</div>
        </header>
      ) : guest && room ? (
        <Stage destination={room.destination} image={image} compact heading="h2" top={top}>
          <p className="stage-line">{tripDates(room.days, room.startDate, room.endDate)}</p>
        </Stage>
      ) : (
        <Stage destination={chosen || place} compact heading="h2" top={top}>
          <p className="stage-line">{chosen ? "Make an account and start planning it." : line}</p>
        </Stage>
      )}
      <main className="room-main auth">{children}</main>
    </Room>
  );
}

export const PasswordInput = forwardRef<HTMLInputElement, ComponentPropsWithoutRef<"input">>(
  (props, ref) => {
    const [shown, setShown] = useState(false);
    return (
      <div className="relative">
        <Input
          {...props}
          ref={ref}
          type={shown ? "text" : "password"}
          style={{ paddingRight: 72 }}
        />
        <button
          type="button"
          className="auth-show"
          onClick={() => setShown(!shown)}
          aria-label={`${shown ? "Hide" : "Show"} password`}
        >
          {shown ? "Hide" : "Show"}
        </button>
      </div>
    );
  },
);
PasswordInput.displayName = "PasswordInput";

/** The form's one main action: says what it's doing, and waits while there's no connection. */
export function SubmitButton({
  busy,
  busyText,
  children,
}: {
  busy: boolean;
  busyText: string;
  children: ReactNode;
}) {
  const online = useOnlineStatus();
  return (
    <>
      {!online && (
        <p role="status" className="auth-note" data-testid="auth-offline">
          You're offline. What you typed stays here until you're back.
        </p>
      )}
      <Button type="submit" size="lg" disabled={busy || !online} data-testid="auth-submit">
        {busy && <LoaderCircle aria-hidden size={20} className="motion-safe:animate-spin" />}
        {busy ? busyText : children}
      </Button>
    </>
  );
}

/** Google first, then the form. Gone if the server says Google sign-in isn't set up. */
export function GoogleButton({
  children,
  mayGo,
}: {
  children: ReactNode;
  /** Asked on click: have they ticked the boxes? */
  mayGo: () => boolean;
}) {
  const { data: providers } = useQuery({
    queryKey: ["/api/v1/auth/providers"],
    queryFn: async () => {
      const res = await fetch("/api/v1/auth/providers");
      if (!res.ok) return { google: false } as any;
      return res.json();
    },
  });
  const online = useOnlineStatus();
  if (providers?.google === false) return null;
  return (
    <div className="auth-google">
      <a
        href={online ? "/api/v1/auth/google?agreed=1" : undefined}
        onClick={(e) => !mayGo() && e.preventDefault()}
        aria-disabled={!online || undefined}
        className="btn w-full"
      >
        <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
          />
          <path
            fill="#34A853"
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
          />
          <path
            fill="#FBBC05"
            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
          />
          <path
            fill="#EA4335"
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
          />
        </svg>
        {children}
      </a>
      <p className="auth-or">or use your email</p>
    </div>
  );
}

export function AuthError({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="auth-note font-semibold">
      {children}
    </p>
  );
}
