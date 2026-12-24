import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Link } from "wouter";
import { AuthError } from "@/components/layout/AuthLayout";
import { Field } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiRequest } from "@/lib/queryClient";

const forgotPasswordSchema = z.object({
  email: z.string().email("Check your email address."),
});

type ForgotPasswordForm = z.infer<typeof forgotPasswordSchema>;

export default function ForgotPasswordPage() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [isSubmitted, setIsSubmitted] = useState(false);

  const form = useForm<ForgotPasswordForm>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: {
      email: "",
    },
  });

  async function onSubmit(data: ForgotPasswordForm) {
    setIsLoading(true);
    setError("");
    try {
      // Raw fetch() here previously skipped the CSRF header apiRequest
      // attaches — silently 403'd in production for any visitor who
      // still had a stale auth cookie present (the CSRF check keys off
      // cookie presence, not validity).
      const response = await apiRequest("POST", "/api/v1/auth/forgot-password", data);
      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || "The email didn't send. Try again.");
      }

      setIsSubmitted(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setIsLoading(false);
    }
  }

  if (isSubmitted) {
    return (
      <>
        <h1>Check your email</h1>
        <p role="status">
          If {form.getValues("email")} has an account, a reset link is on its way. It can take a
          minute, and it may land in spam.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/signin" className="btn">
            Back to sign in
          </Link>
          <Button variant="ghost" onClick={() => setIsSubmitted(false)}>
            Try another email
          </Button>
        </div>
      </>
    );
  }

  const { errors } = form.formState;
  return (
    <>
      <h1>Forgot your password?</h1>
      <p>Tell us your email and we'll send a link to set a new one.</p>
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
        <Field id="email" label="Email" error={errors.email?.message}>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            aria-invalid={!!errors.email}
            {...form.register("email")}
          />
        </Field>
        <AuthError>{error}</AuthError>
        <Button type="submit" size="lg" disabled={isLoading}>
          {isLoading ? "Sending the link" : "Send reset link"}
        </Button>
      </form>
      <Link href="/signin" className="link mt-4">
        Back to sign in
      </Link>
    </>
  );
}
