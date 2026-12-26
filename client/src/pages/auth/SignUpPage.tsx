import { useEffect, useState, type ReactNode } from "react";
import { z } from "zod";
import {
  AuthError,
  GoogleButton,
  PasswordInput,
  SubmitButton,
} from "@/components/layout/AuthLayout";
import { ConsentBoxes, useConsent } from "@/components/page/ConsentBoxes";
import { Field } from "@/components/page/PageParts";
import { Input } from "@/components/ui/input";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useAuthStore } from "@/store";
import { ApiRequestError } from "@/lib/queryClient";
import { afterAuth } from "@/lib/afterAuth";
import { Link, useLocation } from "wouter";
import { NAME_MAX } from "@shared/constants";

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
  const consent = useConsent();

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

    if (!consent.check()) return;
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
          <>
            That email already has an account.{" "}
            <Link href={`/signin${window.location.search}`} className="underline">
              Sign in instead
            </Link>
            {guest !== undefined && " and your trip and votes come with you."}
          </>,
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
          Your trip and your votes come with you. Friends will see the name you use here. Already
          have an account?{" "}
          <Link href={`/signin${window.location.search}`} className="link">
            Log in
          </Link>
        </p>
      ) : (
        <p>
          Already have one?{" "}
          <Link href={`/signin${window.location.search}`} className="link">
            Sign in
          </Link>
        </p>
      )}
      <ConsentBoxes {...consent.props} />
      {guest === undefined && (
        <GoogleButton mayGo={consent.check}>Sign up with Google</GoogleButton>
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
              maxLength={NAME_MAX}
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
              maxLength={NAME_MAX}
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
    </>
  );
}
