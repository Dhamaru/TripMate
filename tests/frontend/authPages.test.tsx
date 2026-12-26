import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useAuthStore } from "@/store";
import SignInPage from "@/pages/auth/SignInPage";
import SignUpPage from "@/pages/auth/SignUpPage";
import ResetPasswordPage from "@/pages/auth/ResetPasswordPage";

const navigate = vi.fn();
vi.mock("wouter", () => ({
  useLocation: () => ["/signin", navigate],
  Link: ({ children, ...props }: any) => <a {...props}>{children}</a>,
}));

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

let sent: any[];
function open(page: JSX.Element, answer: () => Response | Promise<Response>) {
  sent = [];
  globalThis.fetch = vi.fn(async (url: any, init?: any) => {
    if (String(url).includes("/providers")) return json(200, { google: false });
    if (/\/auth\/(sign(in|up)|reset-password)/.test(String(url))) {
      sent.push(JSON.parse(init.body));
      return answer();
    }
    return json(200, {});
  }) as any;
  render(<QueryClientProvider client={new QueryClient()}>{page}</QueryClientProvider>);
}
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { selector: "input" }), { target: { value } });
const submit = () => fireEvent.click(screen.getByTestId("auth-submit"));
const setOnline = (value: boolean) => {
  Object.defineProperty(navigator, "onLine", { value, configurable: true });
  act(() => void window.dispatchEvent(new Event(value ? "online" : "offline")));
};

beforeEach(() => {
  navigate.mockReset();
  setOnline(true);
  useAuthStore.setState({ user: null, isAuthenticated: false });
});

describe("Sign in", () => {
  const fill = () => {
    type("Email", "asha@example.com");
    type("Password", "not-the-one");
  };

  it("keeps the email and says so when the password is wrong", async () => {
    open(<SignInPage />, () => json(401, { error: "Invalid credentials" }));
    fill();
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong email or password");
    expect(screen.getByLabelText("Email")).toHaveValue("asha@example.com");
    expect(screen.getByLabelText("Password", { selector: "input" })).toHaveFocus();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("shows a lock-out as a lock-out, not a wrong password", async () => {
    open(<SignInPage />, () => json(429, { error: "Too many attempts. Please wait 15 minutes." }));
    fill();
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("wait 15 minutes");
  });

  it("drops the old error when the connection goes", async () => {
    open(<SignInPage />, () => json(401, { error: "Invalid credentials" }));
    fill();
    submit();
    await screen.findByRole("alert");
    setOnline(false);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("auth-offline")).toBeInTheDocument();
  });

  it("can't be sent twice while it's signing in", async () => {
    open(<SignInPage />, () => new Promise(() => {}));
    fill();
    submit();
    await waitFor(() => expect(screen.getByTestId("auth-submit")).toHaveTextContent("Signing in"));
    expect(screen.getByTestId("auth-submit")).toBeDisabled();
  });

  it("waits offline with what was typed, and comes back", () => {
    open(<SignInPage />, () => json(200, {}));
    fill();
    setOnline(false);
    expect(screen.getByTestId("auth-offline")).toBeInTheDocument();
    expect(screen.getByTestId("auth-submit")).toBeDisabled();
    setOnline(true);
    expect(screen.queryByTestId("auth-offline")).toBeNull();
    expect(screen.getByTestId("auth-submit")).toBeEnabled();
    expect(screen.getByLabelText("Email")).toHaveValue("asha@example.com");
  });
});

describe("Sign up", () => {
  const fill = (password = "GoaDemo1") => {
    type("First name", "Asha");
    type("Last name", "Rao");
    type("Email", "asha@example.com");
    type(/^Password/, password);
    for (const box of ["consent-age", "consent-terms"]) fireEvent.click(screen.getByTestId(box));
  };

  it("asks for the password once, and can show it", async () => {
    open(<SignUpPage />, () => json(201, { user: { _id: "u1", email: "asha@example.com" } }));
    const box = screen.getByLabelText(/^Password/, { selector: "input" });
    expect(document.querySelectorAll('input[type="password"]')).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(box).toHaveAttribute("type", "text");
    fill();
    submit();
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(sent).toEqual([
      {
        email: "asha@example.com",
        password: "GoaDemo1",
        firstName: "Asha",
        lastName: "Rao",
        over18: true,
        agreed: true,
      },
    ]);
  });

  it("makes no account until both boxes are ticked", async () => {
    open(<SignUpPage />, () => json(201, {}));
    fill();
    fireEvent.click(screen.getByTestId("consent-age"));
    submit();
    expect(await screen.findByText("Tick both boxes to go on.")).toBeInTheDocument();
    expect(sent).toEqual([]);
  });

  it("points at the field that's wrong and sends nothing", () => {
    open(<SignUpPage />, () => json(201, {}));
    fill("abc");
    submit();
    expect(screen.getByRole("alert")).toHaveTextContent("Use at least 6 characters");
    expect(screen.getByLabelText(/^Password/, { selector: "input" })).toHaveFocus();
    expect(sent).toEqual([]);
  });

  it("offers sign in when the email is taken", async () => {
    open(<SignUpPage />, () => json(400, { error: "User already exists" }));
    fill();
    submit();
    expect(await screen.findByRole("link", { name: "Sign in instead" })).toBeInTheDocument();
  });

  it("drops the old error when the connection goes", () => {
    open(<SignUpPage />, () => json(201, {}));
    fill("abc");
    submit();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    setOnline(false);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("isn't signed in when the server emailed a link instead", async () => {
    open(<SignUpPage />, () => json(200, { message: "We've sent a link to set a password." }));
    fill();
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("We've sent a link");
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("Set a new password", () => {
  beforeEach(() => {
    navigate.mockReset();
    window.history.pushState({}, "", "/reset-password?token=abc");
  });
  const type = (value: string) => {
    fireEvent.change(screen.getByLabelText(/new password/i), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Save new password" }));
  };

  it("asks once, with a way to see what was typed", () => {
    open(<ResetPasswordPage />, () => json(200, {}));
    expect(document.querySelectorAll('input[type="password"]')).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(screen.getByLabelText(/new password/i)).toHaveAttribute("type", "text");
  });

  it("stops a short password, ties the reason to the field and moves there", () => {
    open(<ResetPasswordPage />, () => json(200, {}));
    type("abc");
    const field = screen.getByLabelText(/new password/i);
    expect(field).toHaveFocus();
    expect(field).toHaveAccessibleDescription("Use at least 6 characters.");
    expect(sent).toHaveLength(0);
  });

  it("sends the link's token and goes to sign in", async () => {
    open(<ResetPasswordPage />, () => json(200, { message: "ok" }));
    type("longenough");
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/signin"));
    expect(sent).toEqual([{ token: "abc", password: "longenough" }]);
  });

  it("offers a new link when this one has run out", async () => {
    open(<ResetPasswordPage />, () => json(400, { message: "Invalid or expired token" }));
    type("longenough");
    expect(await screen.findByText("Send a new link")).toHaveAttribute("href", "/forgot-password");
  });
});
