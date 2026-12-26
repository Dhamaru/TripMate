import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Field, PageHead } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { appendCompressed } from "@/lib/compressImage";
import { apiRequest } from "@/lib/queryClient";

const TYPES = [
  ["feedback", "An idea or opinion"],
  ["bug", "Something is broken"],
  ["feature", "Something is missing"],
  ["trip-experience", "How a trip went"],
  ["other", "Something else"],
];
const CATEGORIES = [
  ["trip-experience", "My trip"],
  ["trip-planner", "Trip planner"],
  ["journal", "Journal"],
  ["packing-list", "Packing list"],
  ["weather", "Weather"],
  ["translator", "Translator"],
  ["maps", "Maps"],
  ["profile", "Profile"],
  ["ui-ux", "How it looks or works"],
  ["performance", "Speed"],
  ["other", "Other"],
];
const PROMPTS: Record<string, string> = {
  bug: "What were you doing, and what happened instead?",
  "trip-experience": "Favourite moments, surprises, what you'd tell a friend going there",
};

const MAX_ATTACHMENTS = 3;
const MAX_ATTACHMENT_SIZE = 5 * 1024 * 1024; // 5MB, matches the server's multer limit

export default function Feedback() {
  const { user } = useAuth() as any;
  // A guest's address is made up, so a reply to it would go nowhere.
  const email = user?.isGuest ? "" : user?.email || "";
  const [form, setForm] = useState({
    type: "feedback",
    category: "",
    subject: "",
    description: "",
    email,
    tripId: "",
  });

  // The post-trip "how was your trip" reminder (server/scheduler.ts) links
  // here with ?tripId=&type=trip-experience&destination= — prefill the
  // form into that flow instead of a blank generic report. Read once on
  // mount; a user who then changes the Type dropdown away isn't fought.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tripId = params.get("tripId");
    const type = params.get("type");
    const destination = params.get("destination");
    if (type === "trip-experience" || tripId) {
      setForm((prev) => ({
        ...prev,
        type: "trip-experience",
        category: "trip-experience",
        subject: destination ? `My trip to ${destination}` : prev.subject,
        tripId: tripId || "",
      }));
    }
  }, []);
  const [loading, setLoading] = useState(false);
  const [attachments, setAttachments] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { toast } = useToast();
  // What's missing stays marked on the field itself until it's filled in.
  const [submitErrors, setSubmitErrors] = useState<Set<string>>(new Set());

  const handleFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.currentTarget.value = "";
    if (files.length === 0) return;

    const oversized = files.find((f) => f.size > MAX_ATTACHMENT_SIZE);
    if (oversized) {
      toast({
        title: "File too large",
        description: `"${oversized.name}" is over 5MB.`,
        variant: "destructive",
      });
      return;
    }

    setAttachments((prev) => {
      const combined = [...prev, ...files];
      if (combined.length > MAX_ATTACHMENTS) {
        toast({
          title: "Too many files",
          description: `You can attach up to ${MAX_ATTACHMENTS} screenshots.`,
          variant: "destructive",
        });
        return combined.slice(0, MAX_ATTACHMENTS);
      }
      return combined;
    });
  };

  const removeAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const missing = new Set<string>();
    if (!form.category) missing.add("category");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) missing.add("email");
    if (!form.subject.trim()) missing.add("subject");
    if (!form.description.trim()) missing.add("description");
    if (missing.size > 0) {
      setSubmitErrors(missing);
      document.getElementById(`feedback-${[...missing][0]}`)?.focus();
      return;
    }
    setSubmitErrors(new Set());

    setLoading(true);

    try {
      // tripId is "" for every ordinary (non-trip-experience) report —
      // send it only when it's actually set, so the field stays genuinely
      // absent rather than an empty string on most rows.
      const payload = form.tripId ? form : { ...form, tripId: undefined };
      let response: Response;
      if (attachments.length > 0) {
        const fd = new FormData();
        Object.entries(payload).forEach(([key, value]) => value && fd.append(key, value));
        await appendCompressed(fd, "attachments", attachments);
        response = await apiRequest("POST", "/api/v1/feedback", fd);
      } else {
        response = await apiRequest("POST", "/api/v1/feedback", payload);
      }

      if (response.ok) {
        toast({
          title: "Sent",
          description: "Thanks for telling us.",
        });
        setForm({
          type: "feedback",
          category: "",
          subject: "",
          description: "",
          email,
          tripId: "",
        });
        setAttachments([]);
      } else {
        throw new Error("Failed to submit");
      }
    } catch (error) {
      toast({
        title: "Not sent",
        description: "Your message is still here. Try again in a moment.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const set = (key: keyof typeof form, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setSubmitErrors((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  };
  const bad = (key: string) => submitErrors.has(key);

  return (
    <div className="page">
      <div className="split">
        <PageHead title="Tell us" className="split-stay">
          What broke, what's missing, or how your trip went.
        </PageHead>
        <form onSubmit={handleSubmit} noValidate className="grid max-w-xl gap-5">
          <Field id="feedback-type" label="What is it?">
            <Select value={form.type} onValueChange={(v) => set("type", v)}>
              <SelectTrigger id="feedback-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TYPES.map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field
            id="feedback-category"
            label="Which part of TripMate?"
            error={bad("category") && "Choose one."}
          >
            <Select value={form.category} onValueChange={(v) => set("category", v)}>
              <SelectTrigger id="feedback-category" aria-invalid={bad("category")}>
                <SelectValue placeholder="Choose" />
              </SelectTrigger>
              <SelectContent>
                {CATEGORIES.map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field
            id="feedback-email"
            label="Your email"
            error={bad("email") && "Enter an email like you@example.com."}
          >
            <Input
              id="feedback-email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={form.email}
              onChange={(e) => set("email", e.target.value)}
              aria-invalid={bad("email")}
            />
          </Field>
          <Field
            id="feedback-subject"
            label="In a few words"
            error={bad("subject") && "Add a short title."}
          >
            <Input
              id="feedback-subject"
              value={form.subject}
              onChange={(e) => set("subject", e.target.value)}
              aria-invalid={bad("subject")}
            />
          </Field>
          <Field
            id="feedback-description"
            label="The details"
            error={bad("description") && "Tell us a little more."}
          >
            <Textarea
              id="feedback-description"
              className="min-h-40"
              placeholder={PROMPTS[form.type]}
              value={form.description}
              onChange={(e) => set("description", e.target.value)}
              aria-invalid={bad("description")}
            />
          </Field>
          <div>
            <input
              id="feedback-screenshots"
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              aria-label="Screenshots"
              onChange={handleFilesSelected}
              className="hidden"
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
              disabled={attachments.length >= MAX_ATTACHMENTS}
            >
              Add screenshots
            </Button>
            <p className="mt-1.5 text-muted-foreground">
              Up to {MAX_ATTACHMENTS}, if they help. 5MB each.
            </p>
            {attachments.length > 0 && (
              <ul className="mt-3 flex flex-wrap gap-3">
                {attachments.map((file, i) => (
                  <li key={i} className="relative h-28 w-28 overflow-hidden rounded">
                    <img
                      src={URL.createObjectURL(file)}
                      alt={file.name}
                      className="h-full w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => removeAttachment(i)}
                      aria-label={`Remove ${file.name}`}
                      className="absolute right-0 top-0 grid h-11 w-11 place-items-center bg-background"
                    >
                      <X size={20} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Button type="submit" size="lg" disabled={loading}>
            {loading ? "Sending" : "Send"}
          </Button>
        </form>
      </div>
    </div>
  );
}
