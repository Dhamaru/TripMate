import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useLocation, Link } from "wouter";
import { AuthError, PasswordInput } from "@/components/layout/AuthLayout";
import { Field } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";

const resetPasswordSchema = z
  .object({
    password: z.string().min(6, "Use at least 6 characters."),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "The two passwords don't match.",
    path: ["confirmPassword"],
  });

type ResetPasswordForm = z.infer<typeof resetPasswordSchema>;

export default function ResetPasswordPage() {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  // Get token from URL query params
  const urlParams = new URLSearchParams(window.location.search);
  const token = urlParams.get("token");

  const form = useForm<ResetPasswordForm>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: {
      password: "",
      confirmPassword: "",
    },
  });

  async function onSubmit(data: ResetPasswordForm) {
    setIsLoading(true);
    setError("");
    try {
      // Raw fetch() previously skipped the CSRF header apiRequest
      // attaches — silently 403'd in production for any visitor who
      // still had a stale auth cookie present.
      const response = await apiRequest("POST", "/api/v1/auth/reset-password", {
        token,
        password: data.password,
      });
      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || "That didn't save. Ask for a new link and try again.");
      }

      toast({
        title: "Password saved",
        description: "Sign in with your new one.",
      });
      navigate("/signin");
    } catch (err) {
      setError((err as Error).message);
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

  const { errors } = form.formState;
  return (
    <>
      <h1>Set a new password</h1>
      <p>6 characters or more. You'll sign in with it next.</p>
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
        <Field id="password" label="New password" error={errors.password?.message}>
          <PasswordInput
            id="password"
            autoComplete="new-password"
            aria-invalid={!!errors.password}
            {...form.register("password")}
          />
        </Field>
        <Field id="confirmPassword" label="Password again" error={errors.confirmPassword?.message}>
          <PasswordInput
            id="confirmPassword"
            autoComplete="new-password"
            aria-invalid={!!errors.confirmPassword}
            {...form.register("confirmPassword")}
          />
        </Field>
        <AuthError>{error}</AuthError>
        <Button type="submit" size="lg" disabled={isLoading}>
          {isLoading ? "Saving" : "Save new password"}
        </Button>
      </form>
      <Link href="/signin" className="link mt-4">
        Back to sign in
      </Link>
    </>
  );
}
