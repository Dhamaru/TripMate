import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useKeepAwake } from "@/hooks/useKeepAwake";

/** A voice on this device for the language, if it has one. Voices on the network don't count. */
export function voiceFor(voices: SpeechSynthesisVoice[], lang: string) {
  const mine = voices.filter(
    (v) => v.localService && v.lang.toLowerCase().split(/[-_]/)[0] === lang.toLowerCase(),
  );
  return mine.find((v) => v.default) ?? mine[0];
}

/** Browsers fill in their voices a moment after the page opens. */
function useVoice(lang: string) {
  const speech = typeof window === "undefined" ? undefined : window.speechSynthesis;
  const [voices, setVoices] = useState(() => speech?.getVoices() ?? []);
  useEffect(() => {
    if (!speech) return;
    const read = () => setVoices(speech.getVoices());
    read();
    speech.addEventListener?.("voiceschanged", read);
    return () => speech.removeEventListener?.("voiceschanged", read);
  }, [speech]);
  return voiceFor(voices, lang);
}

/** What you can do with a translation: copy it, show it to someone, or play it. */
export function TranslationActions({ text, lang }: { text: string; lang: string }) {
  const { toast } = useToast();
  const voice = useVoice(lang);
  const [copied, setCopied] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [large, setLarge] = useState(false);
  const saying = useRef<SpeechSynthesisUtterance | null>(null);
  useKeepAwake(large);

  const stop = () => {
    if (!saying.current) return;
    saying.current = null;
    setPlaying(false);
    window.speechSynthesis.cancel();
  };
  // New words, or leaving the page: the old ones stop.
  useEffect(() => {
    setCopied(false);
    return stop;
  }, [text, lang]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      toast({
        title: "Not copied",
        description: "Press and hold the words to copy them.",
        variant: "destructive",
      });
    }
  };

  const listen = () => {
    if (playing) return stop();
    if (!voice) return;
    const words = new SpeechSynthesisUtterance(text);
    words.voice = voice;
    words.lang = voice.lang;
    words.rate = 0.9;
    const over = () => {
      if (saying.current !== words) return;
      saying.current = null;
      setPlaying(false);
    };
    words.onend = over;
    words.onerror = () => {
      if (saying.current !== words) return;
      over();
      toast({ title: "Your device couldn't say this", variant: "destructive" });
    };
    window.speechSynthesis.cancel(); // anything stuck from before
    saying.current = words;
    setPlaying(true);
    window.speechSynthesis.speak(words);
  };

  const listenButton = voice && (
    <Button variant="outline" onClick={listen} data-testid="translate-listen">
      {playing ? "Stop" : "Listen"}
    </Button>
  );

  return (
    <div className="flex flex-wrap gap-2.5">
      <Button variant="outline" onClick={copy} data-testid="translate-copy">
        <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
      </Button>
      <Button variant="outline" onClick={() => setLarge(true)} data-testid="translate-large">
        Show large
      </Button>
      {listenButton}
      <Dialog open={large} onOpenChange={setLarge}>
        <DialogContent className="said-large" aria-describedby={undefined}>
          <DialogTitle className="sr-only">Translation in large text</DialogTitle>
          <p
            lang={lang}
            dir="auto"
            data-length={text.length <= 24 ? "short" : text.length <= 90 ? "medium" : "long"}
            data-testid="translate-large-text"
          >
            {text}
          </p>
          {listenButton}
        </DialogContent>
      </Dialog>
    </div>
  );
}
