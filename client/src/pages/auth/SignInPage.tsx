import { useState, useEffect, useRef } from "react";
import { useAuthStore } from "@/store";
import {
  AuthError,
  GoogleButton,
  PasswordInput,
  SubmitButton,
} from "@/components/layout/AuthLayout";
import { ConsentBoxes, useConsent } from "@/components/page/ConsentBoxes";
import { Field } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLocation, Link } from "wouter";
import { z } from "zod";
import { afterAuth } from "@/lib/afterAuth";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { ApiRequestError } from "@/lib/queryClient";

const SignInSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

export default function SignInPage() {
  const online = useOnlineStatus();
  const passwordRef = useRef<HTMLInputElement>(null);
  const [wrong, setWrong] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [guestError, setGuestError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const { signIn, isAuthenticated: signedIn, guestSignIn, user } = useAuthStore();
  // Their place and votes move to the account they sign in to.
  const tripGuest = Boolean(user?.isRoomGuest);
  const isAuthenticated = signedIn && !tripGuest;
  const [, navigate] = useLocation();
  const consent = useConsent();

  const afterSignIn = afterAuth();

  // A stale "wrong password" next to "you're offline" reads as the reason.
  useEffect(() => {
    if (online) return;
    setError("");
    setGuestError("");
    setWrong(false);
  }, [online]);

  // Google OAuth redirects to /app/home with cookie set — no URL token param needed
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get("error");
    if (err === "google_not_configured")
      setError("Google sign-in isn't available right now. Use your email instead.");
    else if (err === "google_link_password_exists")
      setError("This email already has a password. Sign in with that instead.");
    else if (err === "consent") setError("Tick both boxes, then continue with Google.");
    else if (err === "auth_failed") setError("Google sign-in didn't go through. Try again.");
  }, []);

  useEffect(() => {
    if (isAuthenticated) {
      navigate(afterSignIn);
    }
  }, [isAuthenticated, navigate, afterSignIn]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setWrong(false);
    setIsLoading(true);

    try {
      const parsed = SignInSchema.safeParse({ email, password });
      if (!parsed.success) {
        setError("Check your email, and that the password has at least 6 characters.");
        return;
      }
      await signIn(email, password);
      setTimeout(() => navigate(afterSignIn), 100);
    } catch (err: any) {
      if (err instanceof ApiRequestError && err.status === 401) {
        setWrong(true);
        passwordRef.current?.focus();
      } else setError(err?.message || "We couldn't sign you in. Try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleGuestLogin = async () => {
    if (!consent.check()) return;
    setIsLoading(true);
    setGuestError("");
    try {
      await guestSignIn();
      setTimeout(() => navigate(afterSignIn), 100);
    } catch (err: any) {
      setGuestError(err.message || "We couldn't open a guest visit. Try again.");
      setIsLoading(false);
    }
  };

  return (
    <>
      <h1>Sign in</h1>
      <p>
        New here?{" "}
        <Link href={`/signup${window.location.search}`} className="link">
          Create an account
        </Link>
      </p>
      {tripGuest && (
        <p data-testid="guest-signin">
          Your place on the trip and your votes move to your account.
        </p>
      )}
      <ConsentBoxes
        {...consent.props}
        hint={`Only needed to continue with Google${tripGuest ? "" : " or as a guest"}:`}
      />
      <GoogleButton mayGo={consent.check}>Continue with Google</GoogleButton>
      <form onSubmit={handleSubmit}>
        <Field id="email" label="Email">
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </Field>
        <div>
          <Field
            id="password"
            label="Password"
            error={wrong && "Wrong email or password. Check both, or reset your password."}
          >
            <PasswordInput
              ref={passwordRef}
              aria-invalid={wrong || undefined}
              aria-describedby={wrong ? "password-error" : undefined}
              id="password"
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </Field>
          <Link href="/forgot-password" className="link">
            Forgot your password?
          </Link>
        </div>
        <AuthError>{error}</AuthError>
        <SubmitButton busy={isLoading} busyText="Signing in">
          Sign in
        </SubmitButton>
      </form>
      {!tripGuest && (
        <div className="auth-more">
          <Button
            type="button"
            variant="outline"
            onClick={handleGuestLogin}
            disabled={isLoading || !online}
          >
            Look around as a guest
          </Button>
          <AuthError>{guestError}</AuthError>
        </div>
      )}
    </>
  );
}
