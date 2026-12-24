import { useState, useEffect } from "react";
import { useAuthStore } from "@/store";
import { AuthError, GoogleButton, PasswordInput } from "@/components/layout/AuthLayout";
import { Field } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLocation, Link } from "wouter";
import { z } from "zod";
import { afterAuth } from "@/lib/afterAuth";
import { useToast } from "@/hooks/use-toast";

const SignInSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

export default function SignInPage() {
  const { toast } = useToast();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [guestError, setGuestError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const { signIn, isAuthenticated, guestSignIn } = useAuthStore();
  const [, navigate] = useLocation();

  const afterSignIn = afterAuth();

  // Google OAuth redirects to /app/home with cookie set — no URL token param needed
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get("error");
    if (err === "google_not_configured")
      setError("Google sign-in isn't available right now. Use your email instead.");
    else if (err === "google_link_password_exists")
      setError("This email already has a password. Sign in with that instead.");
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
      console.error("Sign in error:", err);
      const msg = err instanceof Error ? err.message : "Invalid credentials";
      if (msg.includes("Google Sign-In")) {
        toast({ title: "Use Google Sign-In", description: msg });
      }
      setError(msg);
    } finally {
      setIsLoading(false);
    }
  };

  const handleGuestLogin = async () => {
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
      <form onSubmit={handleSubmit}>
        <Field id="email" label="Email">
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </Field>
        <div>
          <Field id="password" label="Password">
            <PasswordInput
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
        <Button type="submit" size="lg" disabled={isLoading}>
          {isLoading ? "Signing in" : "Sign in"}
        </Button>
      </form>
      <div className="auth-more">
        <GoogleButton>Continue with Google</GoogleButton>
        <Button type="button" variant="outline" onClick={handleGuestLogin} disabled={isLoading}>
          Look around as a guest
        </Button>
        <AuthError>{guestError}</AuthError>
      </div>
    </>
  );
}
