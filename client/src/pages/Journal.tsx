import { askDelete } from "@/lib/askFirst";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { EntryPhotos } from "@/components/journal/EntryPhotos";
import { Empty, Field, PageHead, Still } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { isUnauthorizedError } from "@/lib/authUtils";
import { appendCompressed } from "@/lib/compressImage";
import { apiRequest } from "@/lib/queryClient";
import type { JournalEntry, User } from "@shared/schema";

/** The first photo that still loads; nothing at all if none do. */
function EntryPhoto({ photos }: { photos: string[] }) {
  const [at, setAt] = useState(0);
  if (at >= photos.length) return null;
  return (
    <img
      src={photos[at]}
      alt=""
      className="diary-photo"
      loading="lazy"
      onError={() => setAt(at + 1)}
    />
  );
}

/** Entries grouped by the day they were written, newest first. */
function byDay(entries: JournalEntry[]): Array<[string, JournalEntry[]]> {
  const at = (e: JournalEntry) => new Date(e.createdAt!).getTime();
  const days = new Map<string, JournalEntry[]>();
  for (const entry of [...entries].sort((a, b) => at(b) - at(a))) {
    const key = new Date(entry.createdAt!).toDateString();
    days.set(key, [...(days.get(key) ?? []), entry]);
  }
  return [...days];
}

export default function Journal() {
  const {
    user,
    isLoading: authLoading,
    isAuthenticated,
  } = useAuth() as { user: User | undefined; isLoading: boolean; isAuthenticated: boolean };
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();

  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<JournalEntry | null>(null);
  const [entryForm, setEntryForm] = useState({
    title: "",
    content: "",
    location: "",
    latitude: "",
    longitude: "",
  });
  const [photos, setPhotos] = useState<FileList | null>(null);
  const [keptPhotos, setKeptPhotos] = useState<string[]>([]);
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<any>(null);
  const [isAugmenting, setIsAugmenting] = useState(false);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      toast({
        title: "You're signed out",
        description: "Sign in to see your journal.",
        variant: "destructive",
      });
      const t = setTimeout(() => navigate("/signin", { replace: true }), 400);
      return () => clearTimeout(t);
    }
  }, [isAuthenticated, authLoading, toast, navigate]);

  const {
    data: journalEntries = [],
    isLoading,
    error: entriesError,
    refetch: refetchEntries,
  } = useQuery<JournalEntry[]>({
    queryKey: ["/api/v1/journal"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/v1/journal?light=true");
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    staleTime: 10_000,
    // Collaborators' new entries arrive via trip rooms this page isn't in;
    // refreshing when the tab regains focus keeps the list current.
    refetchOnWindowFocus: true,
  });

  const handleUnauthorized = () => {
    toast({
      title: "You're signed out",
      description: "Sign in again to carry on.",
      variant: "destructive",
    });
    setTimeout(() => navigate("/signin", { replace: true }), 400);
  };

  const createEntryMutation = useMutation({
    mutationFn: async (formData: FormData) => {
      const response = await apiRequest("POST", "/api/v1/journal", formData);
      if (!response.ok) throw new Error(`${response.status}: ${response.statusText}`);
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/journal"] });
      toast({ title: "Entry saved" });
      setIsCreateDialogOpen(false);
      resetForm();
    },
    onError: (error) => {
      if (isUnauthorizedError(error)) return void handleUnauthorized();
      toast({
        title: "Entry not saved",
        description: "What you wrote is still here. Try again.",
        variant: "destructive",
      });
    },
  });

  const updateEntryMutation = useMutation({
    mutationFn: async (data: { id: string; updates: Partial<JournalEntry> }) => {
      const res = await apiRequest("PUT", `/api/v1/journal/${data.id}`, data.updates);
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/journal"] });
      toast({ title: "Changes saved" });
      setEditingEntry(null);
      setIsCreateDialogOpen(false);
      resetForm();
    },
    onError: (error) => {
      if (isUnauthorizedError(error)) return void handleUnauthorized();
      const status = (error as any)?.status;
      toast({
        title: status === 409 ? "Photos changed" : "Changes not saved",
        description:
          status === 409
            ? "Someone else just changed this entry's photos. Reopen it to see them, then save again."
            : status === 413
              ? "That photo is too large. Please pick a smaller one."
              : "What you wrote is still here. Try again.",
        variant: "destructive",
      });
    },
  });

  const deleteEntryMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/v1/journal/${id}`);
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return true;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/journal"] });
      toast({ title: "Entry deleted" });
    },
    onError: (error) => {
      if (isUnauthorizedError(error)) return void handleUnauthorized();
      toast({
        title: "Entry not deleted",
        description: "Try again in a moment.",
        variant: "destructive",
      });
    },
  });

  const resetForm = () => {
    setEntryForm({ title: "", content: "", location: "", latitude: "", longitude: "" });
    setPhotos(null);
    setKeptPhotos([]);
  };

  const handleAiEnhance = async () => {
    if (!entryForm.content.trim()) {
      toast({
        title: "Nothing to polish yet",
        description: "Write a few words first.",
        variant: "destructive",
      });
      return;
    }
    setIsAugmenting(true);
    try {
      const res = await apiRequest("POST", "/api/v1/journal/augment", {
        content: entryForm.content,
        destination: entryForm.location,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || data?.message || "Your words are unchanged. Try again.");
      }
      setEntryForm((prev) => ({
        ...prev,
        content: data.augmentedContent,
        title:
          prev.title ||
          (data.suggestedLabels?.[0] ? `My ${data.suggestedLabels[0]} Trip` : prev.title),
      }));
      toast({ title: "Polished", description: `Tone: ${data.sentiment}` });
    } catch (err) {
      toast({
        title: "That didn't work",
        description: err instanceof Error ? err.message : "Your words are unchanged. Try again.",
        variant: "destructive",
      });
    } finally {
      setIsAugmenting(false);
    }
  };

  const startListening = () => {
    if (isListening) return;
    if (!("webkitSpeechRecognition" in window)) {
      toast({
        title: "No dictation here",
        description: "This browser can't turn speech into text. Try Chrome.",
        variant: "destructive",
      });
      return;
    }
    const recognition = new (window as any).webkitSpeechRecognition();
    // Continuous + a manual Stop button — the old one-shot mode ended
    // itself after the first pause, which read as broken for anyone
    // dictating more than a sentence. Base text is captured once at start
    // so re-appending doesn't duplicate already-finalized phrases as more
    // results arrive.
    recognition.continuous = true;
    recognition.interimResults = false;
    const baseContent = entryForm.content;
    let finalTranscript = "";
    recognition.onstart = () => setIsListening(true);
    recognition.onend = () => {
      setIsListening(false);
      recognitionRef.current = null;
    };
    recognition.onerror = () => {
      setIsListening(false);
      recognitionRef.current = null;
    };
    recognition.onresult = (event: any) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) {
          finalTranscript += event.results[i][0].transcript + " ";
        }
      }
      setEntryForm((prev) => ({
        ...prev,
        content: `${baseContent} ${finalTranscript}`.trim(),
      }));
    };
    recognitionRef.current = recognition;
    recognition.start();
  };

  const stopListening = () => {
    recognitionRef.current?.stop();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!entryForm.title.trim() || !entryForm.content.trim()) {
      toast({
        title: "Almost there",
        description: "Add a title and a few words.",
        variant: "destructive",
      });
      return;
    }
    const formData = new FormData();
    formData.append("title", entryForm.title);
    formData.append("content", entryForm.content);
    if (entryForm.location) formData.append("location", entryForm.location);
    if (entryForm.latitude) formData.append("latitude", entryForm.latitude);
    if (entryForm.longitude) formData.append("longitude", entryForm.longitude);
    if (photos) await appendCompressed(formData, "photos", photos);

    if (editingEntry) {
      // Positions, not the photos: kept photos are base64 and one phone photo
      // overflows the upload field limit (same fix as JournalDetail.tsx).
      const original = editingEntry.photos || [];
      formData.append(
        "existingPhotoIndexes",
        JSON.stringify(keptPhotos.map((p) => original.indexOf(p)).filter((i) => i >= 0)),
      );
      formData.append("photoCount", String(original.length));
      updateEntryMutation.mutate({ id: editingEntry.id, updates: formData as any });
    } else {
      createEntryMutation.mutate(formData);
    }
  };

  const handleEdit = async (entry: JournalEntry) => {
    // The list this entry came from is fetched with ?light=true, which
    // omits `content` to keep the list response small — editing directly
    // from that data left the textarea permanently blank (and crashed
    // handleSubmit's `.content.trim()` on an undefined value). Fetch the
    // full entry before opening the edit form.
    setEditingEntry(entry);
    setEntryForm({
      title: entry.title,
      content: entry.content || "",
      location: entry.location || "",
      latitude: entry.latitude?.toString() || "",
      longitude: entry.longitude?.toString() || "",
    });
    setKeptPhotos(entry.photos || []);
    setPhotos(null);
    setIsCreateDialogOpen(true);
    try {
      const res = await apiRequest("GET", `/api/v1/journal/${entry.id}`);
      if (res.ok) {
        const full = await res.json();
        setEntryForm((prev) => ({ ...prev, content: full.content || "" }));
        setEditingEntry(full);
        setKeptPhotos(full.photos || []);
      }
    } catch {
      /* keep the light-list fallback already set above */
    }
  };

  const handleDelete = async (id: string) => {
    const title = journalEntries.find((e) => e.id === id)?.title || "this entry";
    if (await askDelete(title)) deleteEntryMutation.mutate(id);
  };

  const handleCancel = () => {
    if (editingEntry) {
      setEntryForm({
        title: editingEntry.title,
        content: editingEntry.content,
        location: editingEntry.location || "",
        latitude: editingEntry.latitude?.toString() || "",
        longitude: editingEntry.longitude?.toString() || "",
      });
      setKeptPhotos(editingEntry.photos || []);
      setPhotos(null);
    }
    setIsCreateDialogOpen(false);
    setEditingEntry(null);
    resetForm();
  };

  const startNew = () => {
    setEditingEntry(null);
    resetForm();
    setIsCreateDialogOpen(true);
  };
  const saving = createEntryMutation.isPending || updateEntryMutation.isPending;
  const hasEntries = journalEntries.length > 0;

  if (authLoading) {
    return (
      <div className="page">
        <Still label="Opening your journal" />
      </div>
    );
  }

  return (
    <div className="page">
      <PageHead
        title="Journal"
        actions={
          hasEntries && (
            <Button data-testid="button-new-entry" onClick={startNew}>
              Write an entry
            </Button>
          )
        }
      />

      <Dialog open={isCreateDialogOpen} onOpenChange={setIsCreateDialogOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingEntry ? "Edit entry" : "New entry"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="grid gap-5" data-testid="journal-entry-form">
            <Field id="journal-title" label="Title">
              <Input
                id="journal-title"
                value={entryForm.title}
                onChange={(e) => setEntryForm((prev) => ({ ...prev, title: e.target.value }))}
                required
                data-testid="input-title"
              />
            </Field>
            <Field id="journal-location" label="Where were you?">
              <Input
                id="journal-location"
                value={entryForm.location}
                onChange={(e) => setEntryForm((prev) => ({ ...prev, location: e.target.value }))}
                data-testid="input-location"
              />
            </Field>
            <div>
              <Field id="journal-content" label="What happened?">
                <Textarea
                  id="journal-content"
                  value={entryForm.content}
                  onChange={(e) => setEntryForm((prev) => ({ ...prev, content: e.target.value }))}
                  placeholder={isListening ? "Listening. Tap Stop when you're done." : undefined}
                  // Typing while dictation is live scrambled the text, so the
                  // field waits until Stop.
                  disabled={isListening}
                  className="min-h-40"
                  required
                  data-testid="textarea-content"
                />
              </Field>
              <div className="mt-2.5 flex flex-wrap gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={isListening ? stopListening : startListening}
                  aria-pressed={isListening}
                >
                  {isListening ? "Stop" : "Dictate"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleAiEnhance}
                  disabled={isAugmenting}
                >
                  {isAugmenting ? "Polishing" : "Polish with AI"}
                </Button>
              </div>
            </div>
            <EntryPhotos
              chosen={photos}
              onChoose={setPhotos}
              kept={keptPhotos}
              onKeep={setKeptPhotos}
            />
            <div className="flex gap-2.5">
              <Button
                type="button"
                onClick={handleCancel}
                variant="outline"
                data-testid="button-cancel"
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving} className="flex-1" data-testid="button-save">
                {saving ? "Saving" : editingEntry ? "Save changes" : "Save entry"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {isLoading ? (
        <Still label="Opening your journal" />
      ) : entriesError && !hasEntries && !isUnauthorizedError(entriesError as Error) ? (
        <Empty
          title="Your journal didn't load"
          action={
            <Button onClick={() => refetchEntries()} data-testid="button-retry-journal">
              Try again
            </Button>
          }
        >
          Your entries are safe. Check your connection.
        </Empty>
      ) : hasEntries ? (
        <div className="diary">
          {byDay(journalEntries).map(([key, entries]) => {
            const date = new Date(key);
            return (
              <section key={key} className="diary-day">
                <h2>
                  {date.getDate()}
                  <span>
                    {date.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}
                  </span>
                </h2>
                <div className="rows">
                  {entries.map((entry) => (
                    <article key={entry.id} className="diary-entry">
                      <Link href={`/app/journal/${entry.id}`}>
                        {entry.photos && entry.photos.length > 0 && (
                          <EntryPhoto photos={entry.photos} />
                        )}
                        <div className="min-w-0">
                          {entry.isRecap && <span className="tag mb-2">Trip recap</span>}
                          <h3>{entry.title}</h3>
                          <p className="mt-1.5 text-muted-foreground">
                            {entry.location && `${entry.location}, `}
                            {new Date(entry.createdAt!).toLocaleTimeString("en-IN", {
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </p>
                          {entry.content && (
                            <p className="mt-2 line-clamp-3 max-w-[60ch]">{entry.content}</p>
                          )}
                        </div>
                      </Link>
                      <div className="flex gap-2.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleEdit(entry)}
                          aria-label={`Edit ${entry.title}`}
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleDelete(entry.id)}
                          aria-label={`Delete ${entry.title}`}
                        >
                          Delete
                        </Button>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <Empty
          trail
          testId="no-journal-entries"
          title="Nothing written yet"
          action={
            <Button onClick={startNew} data-testid="button-create-first-entry">
              Write your first entry
            </Button>
          }
        >
          A few lines and a photo while it's fresh. You'll be glad later.
        </Empty>
      )}
    </div>
  );
}
