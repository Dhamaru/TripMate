import { useState, useEffect } from "react";
import { useAuthStore } from "@/store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useLocation, Link } from "wouter";
import { motion } from "framer-motion";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { Eye, EyeOff } from "lucide-react";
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
  const [showPassword, setShowPassword] = useState(false);
  const { signIn, isAuthenticated, guestSignIn } = useAuthStore();
  const [, navigate] = useLocation();

  const { data: providers } = useQuery({
    queryKey: ["/api/v1/auth/providers"],
    queryFn: async () => {
      const res = await fetch("/api/v1/auth/providers");
      if (!res.ok) return { google: false } as any;
      return res.json();
    },
  });

  // Where to go after sign-in: the protected page that sent the user here, or
  // Home. Only same-site /app paths, so the parameter can't redirect off-site.
  const afterSignIn = (() => {
    const to = new URLSearchParams(window.location.search).get("returnTo") || "";
    return to.startsWith("/app/") ? to : "/app/home";
  })();

  // Google OAuth redirects to /app/home with cookie set — no URL token param needed
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get("error");
    if (err === "google_not_configured")
      setError("Google Sign-In is not configured on the server.");
    else if (err === "google_link_password_exists")
      setError(
        "An account with this email already has a password set. Sign in with your password instead.",
      );
    else if (err === "auth_failed") setError("Google authentication failed. Please try again.");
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
        setError("Please enter a valid email and a password of 6+ characters.");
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
      setGuestError(err.message || "Failed to continue as guest");
      setIsLoading(false);
    }
  };

  return (
    <Card className="bg-white/10 backdrop-blur-xl border-white/15 radius-card p-1 overflow-hidden">
      <CardContent className="p-8">
        <div className="flex flex-col items-center text-center mt-2 mb-8">
          <h2 className="text-3xl font-bold text-white mb-2">Sign In</h2>
          <p className="text-white/60 font-medium">Enter your credentials to access your trips</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="space-y-2">
            <Label htmlFor="email" className="text-sm font-medium text-white ml-1">
              Email Address
            </Label>
            <Input
              id="email"
              type="email"
              autoFocus
              placeholder="Enter your email address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="bg-white/10 border-white/20 h-14 rounded text-white placeholder:text-white/40 focus:border-foreground transition-colors font-medium"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between ml-1">
              <Label htmlFor="password" className="text-sm font-medium text-white">
                Password
              </Label>
              <Link
                href="/forgot-password"
                className="text-[0.8125rem] font-semibold text-foreground hover:text-white "
              >
                Forgot Password?
              </Link>
            </div>
            <div className="relative group">
              <Input
                id="password"
                type={showPassword ? "text" : "password"}
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="bg-white/10 border-white/20 h-14 rounded text-white placeholder:text-white/40 focus:border-foreground transition-colors font-medium pr-12"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="absolute right-2 top-1/2"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </Button>
            </div>
          </div>

          {error && (
            <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }}>
              <Alert className="bg-muted border-input py-3 rounded">
                <AlertDescription className="text-foreground text-sm font-medium">
                  {error}
                </AlertDescription>
              </Alert>
            </motion.div>
          )}

          <Button
            type="submit"
            disabled={isLoading}
            className="w-full"
          >
            {isLoading ? "Signing In..." : "Sign In"}
          </Button>

          {providers?.google !== false && (
            <a href="/api/v1/auth/google" className="block">
              <Button
                type="button"
                variant="outline"
                className="w-full flex"
              >
                <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 24 24">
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
                Continue with Google
              </Button>
            </a>
          )}

          <Button
            type="button"
            variant="outline"
            onClick={handleGuestLogin}
            disabled={isLoading}
            className="w-full"
          >
            Continue as Guest
          </Button>

          {guestError && (
            <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }}>
              <Alert className="bg-muted border-input py-3 rounded">
                <AlertDescription className="text-foreground text-sm font-medium">
                  {guestError}
                </AlertDescription>
              </Alert>
            </motion.div>
          )}
        </form>

        <div className="relative my-8">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-white/10"></div>
          </div>
          <div className="relative flex justify-center text-[0.8125rem] font-bold">
            <span className="bg-transparent px-3 text-white/40">New to TripMate?</span>
          </div>
        </div>

        <Button
          variant="outline"
          className="w-full"
          onClick={() => navigate("/signup")}
        >
          Create Account
        </Button>
      </CardContent>
    </Card>
  );
}
