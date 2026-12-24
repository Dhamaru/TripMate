import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { AuthError, PasswordInput, SubmitButton } from "@/components/layout/AuthLayout";
import { Field } from "@/components/page/PageParts";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, friendlyMessage } from "@/lib/queryClient";

export default function ResetPasswordPage() {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [password, setPassword] = useState("");
  const [wrong, setWrong] = useState("");
  const [error, setError] = useState<ReactNode>("");
  const [isLoading, setIsLoading] = useState(false);
  const token = new URLSearchParams(window.location.search).get("token");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const short = password.length < 6 ? "Use at least 6 characters." : "";
    setWrong(short);
    if (short) return document.getElementById("password")?.focus();

    setIsLoading(true);
    try {
      const response = await apiRequest("POST", "/api/v1/auth/reset-password", { token, password });
      if (response.ok) {
        toast({ title: "Password saved", description: "Sign in with your new one." });
        navigate("/signin");
        return;
      }
      const message = friendlyMessage(response.status, await response.text());
      setError(
        /token|expired|invalid/i.test(message) ? (
          <>
            This link has run out.{" "}
            <Link href="/forgot-password" className="underline">
              Send a new link
            </Link>
          </>
        ) : (
          message
        ),
      );
    } catch {
      setError("That didn't save. Check your connection and try again.");
    } finally {
      setIsLoading(false);
    }
  }

  if (!token) {
    return (
      <>
        <h1>This link has run out</h1>
        <p>Reset links work once, for a short time. Ask for a new one and use the latest email.</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/forgot-password" className="btn btn-main">
            Send a new link
          </Link>
          <Link href="/signin" className="btn">
            Back to sign in
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      <h1>Set a new password</h1>
      <p>You'll sign in with it next.</p>
      <form onSubmit={onSubmit} noValidate>
        <Field id="password" label="New password, 6 characters or more" error={wrong}>
          <PasswordInput
            id="password"
            name="password"
            autoComplete="new-password"
            aria-invalid={!!wrong}
            aria-describedby={wrong ? "password-error" : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </Field>
        <AuthError>{error}</AuthError>
        <SubmitButton busy={isLoading} busyText="Saving">
          Save new password
        </SubmitButton>
      </form>
      <Link href="/signin" className="link mt-4">
        Back to sign in
      </Link>
    </>
  );
}
