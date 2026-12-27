import { askDelete } from "@/lib/askFirst";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useParams } from "wouter";
import { EntryPhotos } from "@/components/journal/EntryPhotos";
import { Empty, Field, PageHead, Still } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { isUnauthorizedError } from "@/lib/authUtils";
import { appendCompressed } from "@/lib/compressImage";
import { apiRequest } from "@/lib/queryClient";
import type { JournalEntry, User } from "@shared/schema";

export default function JournalDetail() {
  const { id } = useParams<{ id: string }>();
  const [, navigate] = useLocation();
  const { isLoading: authLoading, isAuthenticated } = useAuth() as {
    user: User | undefined;
    isLoading: boolean;
    isAuthenticated: boolean;
  };
  const { toast } = useToast();
  const queryClient = useQueryClient();
  // A journal photo can 404 (file no longer exists server-side) — the bare
  // browser broken-image icon + raw alt text read as a rendering bug.
  const [failedPhotos, setFailedPhotos] = useState<Set<string>>(new Set());

  const {
    data: entry,
    isLoading: entryLoading,
    error,
    refetch,
  } = useQuery<JournalEntry>({
    queryKey: [`/api/v1/journal/${id}`],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/v1/journal/${id}`, undefined, 30_000);
      // The page reads the status to tell "gone" from "didn't load".
      if (!res.ok)
        throw Object.assign(new Error(`${res.status}: ${res.statusText}`), { status: res.status });
      return res.json();
    },
    enabled: !!id && isAuthenticated,
  });

  const [isEditing, setIsEditing] = useState(false);
  const [entryForm, setEntryForm] = useState({
    title: "",
    content: "",
    location: "",
    latitude: "",
    longitude: "",
  });
  const [photos, setPhotos] = useState<FileList | null>(null);
  const [keptPhotos, setKeptPhotos] = useState<string[]>([]);

  useEffect(() => {
    if (entry) {
      setEntryForm({
        title: entry.title,
        content: entry.content,
        location: entry.location || "",
        latitude: entry.latitude?.toString() || "",
        longitude: entry.longitude?.toString() || "",
      });
      setKeptPhotos(entry.photos || []);
    }
  }, [entry]);

  const deleteEntryMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/v1/journal/${id}`);
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return true;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/journal"] });
      toast({ title: "Entry deleted" });
      navigate("/app/journal");
      // Or the back button would show it as if it were still there.
      queryClient.removeQueries({ queryKey: [`/api/v1/journal/${id}`] });
    },
    onError: (error) => {
      if (isUnauthorizedError(error)) {
        toast({
          title: "You're signed out",
          description: "Sign in again to carry on.",
          variant: "destructive",
        });
        navigate("/signin");
        return;
      }
      toast({
        title: "Entry not deleted",
        description: "Try again in a moment.",
        variant: "destructive",
      });
    },
  });

  const updateEntryMutation = useMutation({
    mutationFn: async (formData: FormData) => {
      const res = await apiRequest("PUT", `/api/v1/journal/${id}`, formData);
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/v1/journal/${id}`] });
      queryClient.invalidateQueries({ queryKey: ["/api/v1/journal"] });
      toast({ title: "Changes saved" });
      setIsEditing(false);
    },
    onError: (error) => {
      if (isUnauthorizedError(error)) {
        toast({
          title: "You're signed out",
          description: "Sign in again to carry on.",
          variant: "destructive",
        });
        navigate("/signin");
        return;
      }
      // Someone else changed this entry's photos meanwhile; keep the
      // form as typed so nothing is lost.
      if ((error as any)?.status === 409) {
        toast({
          title: "Photos changed",
          description:
            "Someone else just changed this entry's photos. Reload to see them, then save again.",
          variant: "destructive",
        });
        return;
      }
      toast({
        title: "Changes not saved",
        description: "What you wrote is still here. Try again.",
        variant: "destructive",
      });
    },
  });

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
    // Positions, not the photos themselves: kept photos are base64 data URIs
    // and one phone photo exceeds the multipart field limit (edit -> 500).
    const original = entry?.photos || [];
    formData.append(
      "existingPhotoIndexes",
      JSON.stringify(keptPhotos.map((p) => original.indexOf(p)).filter((i) => i >= 0)),
    );
    formData.append("photoCount", String(original.length));

    updateEntryMutation.mutate(formData);
  };

  if (authLoading || entryLoading) {
    return (
      <div className="page">
        <Still label="Opening the entry" />
      </div>
    );
  }

  // Only a 403/404 means the entry is gone; anything else (5xx, timeout,
  // offline) is retryable and shouldn't tell the user it was removed.
  const gone = !error || [403, 404].includes((error as any)?.status);
  // A refresh that failed keeps the entry, and whatever is typed in the form.
  if (!entry || (error && gone)) {
    return (
      <div className="page">
        {gone ? (
          <Empty
            page
            title="Entry not found"
            action={
              <Link href="/app/journal" className="btn btn-main">
                Back to your journal
              </Link>
            }
          >
            It was deleted, or it belongs to someone else.
          </Empty>
        ) : (
          <Empty
            page
            title="This entry didn't load"
            action={<Button onClick={() => refetch()}>Try again</Button>}
          >
            It's safe. Check your connection and try again.
          </Empty>
        )}
      </div>
    );
  }

  const handleShare = () => {
    const shareData = {
      title: entry.title,
      text: entry.content,
      url: window.location.href,
    };
    if (navigator.share) {
      navigator.share(shareData).catch(() => {});
    } else {
      navigator.clipboard.writeText(window.location.href);
      toast({ title: "Link copied" });
    }
  };

  const written = new Date(entry.createdAt!);
  const photosShown = (entry.photos ?? []).filter((p) => !failedPhotos.has(p));

  return (
    <div className="page">
      <Link href="/app/journal" className="link">
        Back to your journal
      </Link>
      {isEditing ? (
        <div className="split mt-2">
          <PageHead title="Edit entry" className="split-stay" />
          <form onSubmit={handleSubmit} className="grid max-w-xl gap-5">
            <Field id="entry-title" label="Title">
              <Input
                id="entry-title"
                value={entryForm.title}
                onChange={(e) => setEntryForm((prev) => ({ ...prev, title: e.target.value }))}
                data-testid="input-journal-title"
                required
              />
            </Field>
            <Field id="entry-location" label="Where were you?">
              <Input
                id="entry-location"
                value={entryForm.location}
                onChange={(e) => setEntryForm((prev) => ({ ...prev, location: e.target.value }))}
              />
            </Field>
            <Field id="entry-content" label="What happened?">
              <Textarea
                id="entry-content"
                value={entryForm.content}
                onChange={(e) => setEntryForm((prev) => ({ ...prev, content: e.target.value }))}
                className="min-h-60"
                required
              />
            </Field>
            <EntryPhotos
              chosen={photos}
              onChoose={setPhotos}
              kept={keptPhotos}
              onKeep={setKeptPhotos}
            />
            <div className="flex gap-2.5">
              <Button type="button" variant="outline" onClick={() => setIsEditing(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                data-testid="button-save-journal"
                disabled={updateEntryMutation.isPending}
                className="flex-1"
              >
                {updateEntryMutation.isPending ? "Saving" : "Save changes"}
              </Button>
            </div>
          </form>
        </div>
      ) : (
        <article className="split mt-2">
          <PageHead
            title={entry.title}
            className="entry-head split-stay"
            actions={
              <>
                <Button
                  variant="outline"
                  onClick={() => setIsEditing(true)}
                  data-testid="button-edit-journal"
                >
                  Edit
                </Button>
                <Button variant="outline" onClick={handleShare}>
                  Share
                </Button>
                <Button
                  variant="ghost"
                  onClick={async () => {
                    if (await askDelete(entry.title)) deleteEntryMutation.mutate(entry.id);
                  }}
                >
                  Delete
                </Button>
              </>
            }
          >
            {entry.location && (
              <>
                {entry.location}
                <br />
              </>
            )}
            {written.toLocaleDateString("en-IN", {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
            , {written.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}
          </PageHead>
          <div>
            {photosShown.length > 0 && (
              <div className="entry-photos">
                {photosShown.map((photo, i) => (
                  <img
                    key={i}
                    src={photo}
                    alt={`${entry.title}, photo ${i + 1} of ${photosShown.length}`}
                    loading={i ? "lazy" : undefined}
                    onError={() => setFailedPhotos((prev) => new Set(prev).add(photo))}
                  />
                ))}
              </div>
            )}
            <p className="entry-text">{entry.content}</p>
          </div>
        </article>
      )}
    </div>
  );
}
