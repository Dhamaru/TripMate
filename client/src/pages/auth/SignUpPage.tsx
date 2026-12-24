import { useState } from "react";
import { z } from "zod";
import { AuthError, GoogleButton, PasswordInput } from "@/components/layout/AuthLayout";
import { Field } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuthStore } from "@/store";
import { afterAuth } from "@/lib/afterAuth";
import { Link, useLocation } from "wouter";

const SignUpSchema = z
  .object({
    firstName: z.string().min(1, "Add your first name."),
    lastName: z.string().min(1, "Add your last name."),
    email: z.string().email("Check your email address."),
    password: z.string().min(6, "Your password needs at least 6 characters."),
    confirmPassword: z.string().min(6),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "The two passwords don't match.",
    path: ["confirmPassword"],
  });

export default function SignUpPage() {
  const [formData, setFormData] = useState({
    email: "",
    password: "",
    confirmPassword: "",
    firstName: "",
    lastName: "",
  });
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const { signUp } = useAuthStore();
  const [, navigate] = useLocation();

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData((prev) => ({
      ...prev,
      [e.target.name]: e.target.value,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    const parsed = SignUpSchema.safeParse(formData);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      setError(
        firstIssue?.message || "Please enter valid details: name (1+), email, password (6+).",
      );
      return;
    }

    setIsLoading(true);

    try {
      await signUp(formData.email, formData.password, formData.firstName, formData.lastName);
      navigate(afterAuth());
    } catch (err: any) {
      setError(err.message || "We couldn't create your account. Try again.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <>
      <h1>Create account</h1>
      <p>
        Already have one?{" "}
        <Link href={`/signin${window.location.search}`} className="link">
          Sign in
        </Link>
      </p>
      <form onSubmit={handleSubmit}>
        <div className="grid grid-cols-2 gap-3">
          <Field id="firstName" label="First name">
            <Input
              id="firstName"
              name="firstName"
              autoComplete="given-name"
              value={formData.firstName}
              onChange={handleChange}
              required
            />
          </Field>
          <Field id="lastName" label="Last name">
            <Input
              id="lastName"
              name="lastName"
              autoComplete="family-name"
              value={formData.lastName}
              onChange={handleChange}
              required
            />
          </Field>
        </div>
        <Field id="email" label="Email">
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={formData.email}
            onChange={handleChange}
            required
          />
        </Field>
        <Field id="password" label="Password" hint="6 characters or more.">
          <PasswordInput
            id="password"
            name="password"
            autoComplete="new-password"
            value={formData.password}
            onChange={handleChange}
            required
          />
        </Field>
        <Field id="confirmPassword" label="Password again">
          <PasswordInput
            id="confirmPassword"
            name="confirmPassword"
            autoComplete="new-password"
            value={formData.confirmPassword}
            onChange={handleChange}
            required
          />
        </Field>
        <AuthError>{error}</AuthError>
        <Button type="submit" size="lg" disabled={isLoading}>
          {isLoading ? "Creating your account" : "Create account"}
        </Button>
      </form>
      <div className="auth-more">
        <GoogleButton>Sign up with Google</GoogleButton>
        <p className="text-muted-foreground">
          By creating an account you agree to our{" "}
          <Link href="/terms" className="underline underline-offset-4">
            terms
          </Link>{" "}
          and{" "}
          <Link href="/privacy" className="underline underline-offset-4">
            privacy policy
          </Link>
          .
        </p>
      </div>
    </>
  );
}
