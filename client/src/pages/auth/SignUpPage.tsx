import { useEffect, useState, type ReactNode } from "react";
import { z } from "zod";
import {
  AuthError,
  GoogleButton,
  PasswordInput,
  SubmitButton,
} from "@/components/layout/AuthLayout";
import { Field } from "@/components/page/PageParts";
import { Input } from "@/components/ui/input";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useAuthStore } from "@/store";
import { ApiRequestError } from "@/lib/queryClient";
import { afterAuth } from "@/lib/afterAuth";
import { Link, useLocation } from "wouter";

const SignUpSchema = z.object({
  firstName: z.string().trim().min(1, "Add your first name."),
  lastName: z.string().trim().min(1, "Add your last name."),
  email: z.string().email("Check your email address."),
  password: z.string().min(6, "Use at least 6 characters."),
});
type FieldName = keyof z.infer<typeof SignUpSchema>;

export default function SignUpPage() {
  const [formData, setFormData] = useState({
    email: "",
    password: "",
    firstName: useAuthStore.getState().user?.firstName ?? "",
    lastName: "",
  });
  const [error, setError] = useState<ReactNode>("");
  const [wrong, setWrong] = useState<Partial<Record<FieldName, string>>>({});
  const [isLoading, setIsLoading] = useState(false);
  const { signUp, user } = useAuthStore();
  const guest = user?.isRoomGuest ? user.firstName || "" : undefined;
  const [, navigate] = useLocation();

  const online = useOnlineStatus();
  useEffect(() => {
    if (online) return;
    setError("");
    setWrong({});
  }, [online]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData((prev) => ({
      ...prev,
      [e.target.name]: e.target.value,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setWrong({});

    const parsed = SignUpSchema.safeParse(formData);
    if (!parsed.success) {
      const issues = parsed.error.issues;
      setWrong(Object.fromEntries(issues.map((i) => [i.path[0], i.message])));
      document.getElementById(String(issues[0].path[0]))?.focus();
      return;
    }

    setIsLoading(true);

    try {
      const { email, password, firstName, lastName } = parsed.data;
      const next = afterAuth(); // before PublicRoute moves on and the address changes
      const instead = await signUp(email, password, firstName, lastName);
      if (instead) setError(instead);
      else navigate(next);
    } catch (err: any) {
      if (err instanceof ApiRequestError && /already exists/i.test(err.message))
        setError(
          guest !== undefined ? (
            "That email already has an account. Use another one to keep this trip and your votes."
          ) : (
            <>
              That email already has an account.{" "}
              <Link href={`/signin${window.location.search}`} className="underline">
                Sign in instead
              </Link>
            </>
          ),
        );
      else setError(err?.message || "We couldn't create your account. Try again.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <>
      <h1>Create account</h1>
      {guest !== undefined ? (
        <p data-testid="guest-signup">
          Your trip and your votes come with you. Friends will see the name you use here.
        </p>
      ) : (
        <>
          <p>
            Already have one?{" "}
            <Link href={`/signin${window.location.search}`} className="link">
              Sign in
            </Link>
          </p>
          <GoogleButton>Sign up with Google</GoogleButton>
        </>
      )}
      <form onSubmit={handleSubmit} noValidate>
        <div className="grid grid-cols-2 gap-3">
          <Field id="firstName" label="First name" error={wrong.firstName}>
            <Input
              id="firstName"
              aria-invalid={!!wrong.firstName}
              aria-describedby={wrong.firstName && "firstName-error"}
              name="firstName"
              autoComplete="given-name"
              value={formData.firstName}
              onChange={handleChange}
              required
            />
          </Field>
          <Field id="lastName" label="Last name" error={wrong.lastName}>
            <Input
              id="lastName"
              aria-invalid={!!wrong.lastName}
              aria-describedby={wrong.lastName && "lastName-error"}
              name="lastName"
              autoComplete="family-name"
              value={formData.lastName}
              onChange={handleChange}
              required
            />
          </Field>
        </div>
        <Field id="email" label="Email" error={wrong.email}>
          <Input
            id="email"
            aria-invalid={!!wrong.email}
            aria-describedby={wrong.email && "email-error"}
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={formData.email}
            onChange={handleChange}
            required
          />
        </Field>
        <Field id="password" label="Password, 6 characters or more" error={wrong.password}>
          <PasswordInput
            id="password"
            aria-invalid={!!wrong.password}
            aria-describedby={wrong.password && "password-error"}
            name="password"
            autoComplete="new-password"
            value={formData.password}
            onChange={handleChange}
            required
          />
        </Field>
        <AuthError>{error}</AuthError>
        <SubmitButton busy={isLoading} busyText="Creating your account">
          Create account
        </SubmitButton>
      </form>
      <div className="auth-more">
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
