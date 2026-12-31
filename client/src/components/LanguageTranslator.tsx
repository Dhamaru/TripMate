import { ToolAbout } from "@/components/page/ToolAbout";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Field, PageHead, Still } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TranslationActions } from "@/components/Translation";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { friendlyMessage, apiRequest } from "@/lib/queryClient";
import "./tools.css";

const LANGUAGES = [
  { code: "auto", name: "Detect language" },
  { code: "en", name: "English" },
  { code: "hi", name: "Hindi" },
  { code: "ta", name: "Tamil" },
  { code: "te", name: "Telugu" },
  { code: "kn", name: "Kannada" },
  { code: "ml", name: "Malayalam" },
  { code: "gu", name: "Gujarati" },
  { code: "mr", name: "Marathi" },
  { code: "pa", name: "Punjabi" },
  { code: "bn", name: "Bengali" },
  { code: "ur", name: "Urdu" },
  { code: "fr", name: "French" },
  { code: "de", name: "German" },
  { code: "es", name: "Spanish" },
];

interface TranslationResult {
  translatedText: string;
  pronunciation?: string;
  source?: "google" | "gemini" | "mymemory";
}

async function runTranslate(
  text: string,
  sourceLang: string,
  targetLang: string,
): Promise<TranslationResult> {
  if (!navigator.onLine) throw new Error("You're offline. Translating needs a connection.");
  const payload = { text, sourceLang, targetLang };
  const res = await apiRequest("POST", "/api/v1/translate", payload);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const message =
      res.status === 429
        ? "Too many translations at once. Wait a moment and try again."
        : body?.error || body?.message || friendlyMessage(res.status, "");
    throw new Error(message);
  }
  const data = await res.json();
  if (!data?.translatedText) throw new Error("No translation came back. Try again.");
  return {
    translatedText: String(data?.translatedText || ""),
    pronunciation: String(data?.pronunciation || ""),
    source: data?.source,
  };
}

function LanguageSelect({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (code: string) => void;
}) {
  return (
    <Field id={id} label={label}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id}>
          <SelectValue placeholder="Choose" />
        </SelectTrigger>
        <SelectContent>
          {LANGUAGES.map((lang) => (
            <SelectItem key={lang.code} value={lang.code}>
              {lang.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

export function LanguageTranslator() {
  const [text, setText] = useState(
    () => new URLSearchParams(window.location.search).get("text")?.slice(0, 200) ?? "",
  );
  const [fromLanguage, setFromLanguage] = useState("en");
  const [toLanguage, setToLanguage] = useState("hi");
  const [replyText, setReplyText] = useState("");
  const { toast } = useToast();

  const {
    data: translation,
    isLoading,
    refetch,
  } = useQuery<TranslationResult>({
    queryKey: ["/translate", fromLanguage, toLanguage, text],
    enabled: false,
    queryFn: ({ queryKey }) => {
      const [, from, to, inputRaw] = queryKey as [string, string, string, string];
      return runTranslate(String(inputRaw), String(from), String(to));
    },
  });

  const {
    data: replyTranslation,
    isLoading: isReplyLoading,
    refetch: refetchReply,
  } = useQuery<TranslationResult>({
    queryKey: ["/translate-reply", toLanguage, fromLanguage, replyText],
    enabled: false,
    queryFn: ({ queryKey }) => {
      const [, from, to, inputRaw] = queryKey as [string, string, string, string];
      return runTranslate(String(inputRaw), String(from), String(to));
    },
  });

  const handleTranslateClick = async () => {
    if (!text.trim()) return;
    const result = await refetch();
    if (result.error) {
      toast({
        title: "Translation failed",
        description:
          result.error instanceof Error
            ? result.error.message
            : "Something went wrong. Please try again.",
        variant: "destructive",
      });
    }
  };

  const handleReplyTranslateClick = async () => {
    if (!replyText.trim()) return;
    const result = await refetchReply();
    if (result.error) {
      toast({
        title: "Translation failed",
        description:
          result.error instanceof Error
            ? result.error.message
            : "Something went wrong. Please try again.",
        variant: "destructive",
      });
    }
  };

  const swapLanguages = () => {
    setFromLanguage(toLanguage);
    setToLanguage(fromLanguage);
  };

  const onEnter = (run: () => void) => (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      run();
    }
  };
  const language = (code: string) => LANGUAGES.find((l) => l.code === code)?.name ?? "";
  const backup = translation?.source === "mymemory";

  return (
    <div data-testid="language-translator">
      <PageHead title="Translate" />
      <ToolAbout tool="translate" />
      <div className="mt-6 grid max-w-xl gap-6">
        <div className="swap">
          <LanguageSelect
            id="translate-from"
            label="You speak"
            value={fromLanguage}
            onChange={setFromLanguage}
          />
          <Button type="button" onClick={swapLanguages} variant="outline">
            Swap
          </Button>
          <LanguageSelect
            id="translate-to"
            label="They speak"
            value={toLanguage}
            onChange={setToLanguage}
          />
        </div>
      </div>

      <div className="talk">
        <section>
          <h2>Say it</h2>
          <Field id="translate-text-to-translate" label="What do you want to say?">
            <Textarea
              id="translate-text-to-translate"
              className="min-h-28"
              maxLength={2000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onEnter(handleTranslateClick)}
              placeholder="How much is this?"
            />
          </Field>
          <Button onClick={handleTranslateClick} disabled={isLoading || !text.trim()}>
            {isLoading ? "Translating" : "Translate"}
          </Button>
          <div aria-live="polite">
            {isLoading ? (
              <Still label="Finding the words" />
            ) : (
              translation?.translatedText && (
                <>
                  <p className="said" lang={toLanguage} dir="auto">
                    {translation.translatedText}
                  </p>
                  {translation.pronunciation && (
                    <p className="mt-2 text-muted-foreground">Say: {translation.pronunciation}</p>
                  )}
                  {backup && (
                    <p className="mt-2 text-muted-foreground">
                      From our backup translator, so rarer phrases may be off.
                    </p>
                  )}
                </>
              )
            )}
          </div>
          {!isLoading && translation?.translatedText && (
            <TranslationActions text={translation.translatedText} lang={toLanguage} />
          )}
        </section>

        <section>
          <h2>Read their reply</h2>
          <Field
            id="translate-reply"
            label={
              toLanguage === "auto"
                ? "What they wrote"
                : `What they wrote in ${language(toLanguage)}`
            }
          >
            <Textarea
              id="translate-reply"
              className="min-h-28"
              maxLength={2000}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              onKeyDown={onEnter(handleReplyTranslateClick)}
              placeholder="Paste it here"
            />
          </Field>
          <Button
            variant="outline"
            onClick={handleReplyTranslateClick}
            disabled={isReplyLoading || !replyText.trim()}
          >
            {isReplyLoading ? "Translating" : "Translate the reply"}
          </Button>
          <div aria-live="polite">
            {isReplyLoading ? (
              <Still label="Finding the words" />
            ) : (
              replyTranslation?.translatedText && (
                <p className="said" lang={fromLanguage}>
                  {replyTranslation.translatedText}
                </p>
              )
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
