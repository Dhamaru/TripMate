import React, { useState } from "react";
import { Empty, Field, PageHead } from "@/components/page/PageParts";
import { PublicPage } from "@/components/page/PublicPage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";

export default function ContactUs() {
  const { toast } = useToast();
  const [submitted, setSubmitted] = useState(false);

  const [sending, setSending] = useState(false);

  // Goes to the same inbox as in-app feedback, which also emails the sender
  // a confirmation. This form used to say "sent" and discard the message.
  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const name = `${data.get("firstName")} ${data.get("lastName")}`.trim();
    setSending(true);
    try {
      const res = await apiRequest("POST", "/api/v1/feedback", {
        type: "feedback",
        category: "contact",
        subject: `Contact form message from ${name}`,
        description: String(data.get("message")),
        email: String(data.get("email")),
      });
      if (!res.ok) throw new Error(String(res.status));
      form.reset();
      setSubmitted(true);
    } catch {
      toast({
        title: "Message not sent",
        description: "Something went wrong. Please try again in a few minutes.",
        variant: "destructive",
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <PublicPage>
      <div className="split">
        <PageHead title="Write to us" className="split-stay">
          Questions, problems or ideas. We'll reply by email.
        </PageHead>
        {submitted ? (
          <div role="status">
            <Empty
              title="Message sent"
              action={
                <Button variant="outline" onClick={() => setSubmitted(false)}>
                  Send another
                </Button>
              }
            >
              Thanks for writing. We'll reply to the email address you gave.
            </Empty>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="grid max-w-xl gap-5">
            <div className="trip-form-pair">
              <Field id="firstName" label="First name">
                <Input
                  id="firstName"
                  name="firstName"
                  data-testid="contact-firstName"
                  autoComplete="given-name"
                  required
                />
              </Field>
              <Field id="lastName" label="Last name">
                <Input
                  id="lastName"
                  name="lastName"
                  data-testid="contact-lastName"
                  autoComplete="family-name"
                  required
                />
              </Field>
            </div>
            <Field id="email" label="Email">
              <Input
                id="email"
                name="email"
                data-testid="contact-email"
                autoComplete="email"
                type="email"
                placeholder="you@example.com"
                required
              />
            </Field>
            <Field id="message" label="Message">
              <Textarea
                id="message"
                name="message"
                data-testid="contact-message"
                className="min-h-40"
                required
              />
            </Field>
            <Button type="submit" size="lg" data-testid="contact-submit" disabled={sending}>
              {sending ? "Sending" : "Send message"}
            </Button>
          </form>
        )}
      </div>
    </PublicPage>
  );
}
