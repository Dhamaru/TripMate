import { askFirst } from "@/lib/askFirst";
import { Empty, Failed, Still } from "@/components/page/PageParts";
import { forgetTrip } from "@/lib/forgetTrip";
import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuthStore, useTripStore } from "@/store";
import { useLocation } from "wouter";
import { apiRequestJson } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface CollaboratorManagerProps {
  tripId: string;
  ownerId: string;
  /** False only when the trip is known to have no live invite link. */
  hasInviteLink?: boolean;
  /** Outlined, when something else is the main action. */
  quiet?: boolean;
  /** Opened straight away, from "Invite friends" on Your trips. */
  startOpen?: boolean;
}

// Every model's toJSON (shared/schema.ts baseToJSON) rewrites _id -> id, so
// a populated collaborator's userId object never actually carries `_id` —
// only `.id`. Reading `._id` here always returned undefined, silently
// falling back to the whole User object, which meant "remove collaborator"
// sent the URL-encoded string "[object Object]" to the server, matched
// nothing, and no-op'd behind a false "Removed from the trip" success toast.
function getCollaboratorUserId(col: any): string {
  return String(col?.userId?.id || col?.userId?._id || col?.userId || "");
}

export function CollaboratorManager({
  tripId,
  ownerId,
  hasInviteLink = true,
  quiet = false,
  startOpen = false,
}: CollaboratorManagerProps) {
  const { user } = useAuthStore();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"editor" | "viewer">("viewer");
  const [isOpen, setIsOpen] = useState(false);
  useEffect(() => {
    if (startOpen) setIsOpen(true);
  }, [startOpen]);
  const [resetting, setResetting] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);

  const isOwner = user?.id === ownerId || (user as any)?._id === ownerId;
  const myId = String(user?.id ?? (user as any)?._id ?? "");
  const [, navigate] = useLocation();

  // Live-caught bug: a collaborator added anywhere other than this exact
  // mounted instance's own addMutation — the socket "collaborators-updated"
  // broadcast, which every add/remove fires, only ever does
  // useTripStore().fetchTrip(id) in TripDetail.tsx, a completely separate
  // store from this component's own React Query cache — left this query
  // stuck on its first (often empty) snapshot forever. The global
  // staleTime:Infinity (client/src/lib/queryClient.ts) means it never
  // self-corrects without an explicit invalidate, and this dialog's
  // content fully unmounts on close (plain Radix Dialog, no forceMount),
  // so relying on invalidateQueries firing while an observer happens to
  // still be mounted is fragile. Force a fresh fetch on every open instead
  // of trusting cache/invalidation timing — this dialog is opened rarely
  // enough that the extra request is free.
  const {
    data: collaborators,
    isLoading,
    isError: crewFailed,
    refetch: loadCrew,
  } = useQuery({
    queryKey: ["trips", tripId, "collaborators"],
    queryFn: () => apiRequestJson<any[]>("GET", `/api/v1/trips/${tripId}/collaborators`),
    enabled: !!tripId,
    refetchOnMount: "always",
  });

  const addMutation = useMutation({
    mutationFn: (data: { email: string; role: string }) =>
      apiRequestJson("POST", `/api/v1/trips/${tripId}/collaborators`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["trips", tripId, "collaborators"] });
      toast({
        title: "Added to the trip",
        description: "They'll see it next time they open TripMate.",
      });
      setEmail("");
    },
    onError: (error: any) => {
      toast({
        title: "We couldn't add them",
        description: error.message || "Check the email address and try again.",
        variant: "destructive",
      });
    },
  });

  const removeMutation = useMutation({
    mutationFn: ({ id: collaboratorId }: { id: string; resetLink?: boolean }) =>
      apiRequestJson("DELETE", `/api/v1/trips/${tripId}/collaborators/${collaboratorId}`),
    onSuccess: async (_data, { id: collaboratorId, resetLink }) => {
      if (!isOwner && collaboratorId === myId) {
        await forgetTrip(tripId);
        toast({ title: "You left the trip" });
        navigate("/app/trips");
        return;
      }
      queryClient.invalidateQueries({ queryKey: ["trips", tripId, "collaborators"] });
      setRemoving(null);
      if (resetLink) {
        inviteMutation.mutate(true);
        return;
      }
      toast({
        title: "Removed from the trip",
        description: "They can no longer see it.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "We couldn't remove them",
        description: error.message || "Try again in a moment.",
        variant: "destructive",
      });
    },
  });

  // Under the member list's key, so whatever refreshes that refreshes this.
  const { data: left } = useQuery({
    queryKey: ["trips", tripId, "collaborators", "left"],
    queryFn: () =>
      apiRequestJson<Array<{ id: string; name: string }>>("GET", `/api/v1/trips/${tripId}/left`),
    enabled: !!tripId && isOwner && isOpen,
    refetchOnMount: "always",
  });
  const allowMutation = useMutation({
    mutationFn: ({ id }: { id: string; name: string }) =>
      apiRequestJson("DELETE", `/api/v1/trips/${tripId}/left/${id}`),
    onSuccess: (_data, { name }) => {
      void queryClient.invalidateQueries({ queryKey: ["trips", tripId, "collaborators"] });
      toast({
        title: `${name} can come back`,
        description: "The invite link works for them again.",
      });
    },
    onError: (error: any) =>
      toast({
        title: "That didn't save",
        description: error.message || "Try again in a moment.",
        variant: "destructive",
      }),
  });

  const outMutation = useMutation({
    mutationFn: ({ id, out }: { id: string; out: boolean }) =>
      apiRequestJson("PUT", `/api/v1/trips/${tripId}/collaborators/${id}/out`, { out }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["trips", tripId, "collaborators"] });
      // The live update skips whoever made the change, so ask for the new counts.
      void useTripStore.getState().fetchTrip(tripId);
    },
    onError: (error: any) => {
      toast({
        title: "That didn't save",
        description: error.message || "Try again in a moment.",
        variant: "destructive",
      });
    },
  });

  const inviteMutation = useMutation({
    mutationFn: (rotate: boolean) =>
      apiRequestJson<{ inviteToken: string }>("POST", `/api/v1/trips/${tripId}/invite`, { rotate }),
    onSuccess: async (data, rotate) => {
      const url = `${window.location.origin}/join/${data.inviteToken}`;
      await navigator.clipboard?.writeText(url).catch(() => {});
      setResetting(false);
      toast({
        title: rotate ? "Invite link reset" : "Invite link copied",
        description: rotate
          ? "The old one no longer works, so nobody can use it to come back. The new one is copied."
          : "Paste it in your group chat.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "We couldn't get the link",
        description: err?.message || "Please try again.",
        variant: "destructive",
      });
    },
  });

  const handleAddCollaborator = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    addMutation.mutate({ email, role });
  };

  const linkIsLive = hasInviteLink || Boolean(inviteMutation.data);
  const link =
    inviteMutation.data && `${window.location.origin}/join/${inviteMutation.data.inviteToken}`;

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>
        <Button
          size="sm"
          className="bar-invite"
          variant={isOwner && !quiet ? "default" : "outline"}
          data-testid="button-trip-team"
        >
          {isOwner ? "Invite friends" : "Who's in"}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isOwner ? "Invite friends" : "Who's in"}</DialogTitle>
          <DialogDescription>
            {isOwner
              ? "Drop one link in the group chat. Anyone who opens it can see the plan and vote, no account needed."
              : "Everyone on this trip."}
          </DialogDescription>
        </DialogHeader>

        {isOwner && removing && (
          <div className="border-y-4 border-foreground py-4" data-testid="remove-member">
            <h3>Remove {removing.name}?</h3>
            <p className="mb-3 mt-1">
              They lose access now and their votes come off.
              {linkIsLive &&
                " The invite link stops working for them, unless you allow them back. A nickname guest could still open it in another browser: reset the link to rule that out. Friends who haven't joined yet will then need the new one."}
            </p>
            <div className="flex flex-wrap gap-2">
              {linkIsLive && (
                <Button
                  variant="outline"
                  disabled={removeMutation.isPending}
                  onClick={() => removeMutation.mutate({ id: removing.id, resetLink: true })}
                >
                  Remove and reset invite link
                </Button>
              )}
              <Button
                variant="outline"
                disabled={removeMutation.isPending}
                onClick={() => removeMutation.mutate({ id: removing.id })}
              >
                {linkIsLive ? "Only remove" : "Remove"}
              </Button>
              <Button variant="ghost" onClick={() => setRemoving(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        {isOwner && (
          <div className="grid gap-3">
            {link && (
              <Input
                readOnly
                aria-label="Invite link"
                value={link}
                onFocus={(e) => e.currentTarget.select()}
              />
            )}
            <div className="flex flex-wrap gap-3">
              <Button
                className="flex-1"
                disabled={inviteMutation.isPending}
                onClick={() => inviteMutation.mutate(false)}
                data-testid="button-copy-invite"
              >
                {inviteMutation.isPending ? "Getting the link" : "Copy invite link"}
              </Button>
              {link && (
                <a
                  className="btn flex-1"
                  href={`https://wa.me/?text=${encodeURIComponent(`Vote on our trip plan: ${link}`)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Send on WhatsApp
                </a>
              )}
            </div>
            {linkIsLive && !resetting && (
              <Button
                variant="ghost"
                className="justify-self-start"
                onClick={() => setResetting(true)}
                data-testid="button-reset-invite"
              >
                Reset invite link
              </Button>
            )}
            {resetting && (
              <div className="border-y-4 border-foreground py-4" data-testid="reset-invite">
                <h3>Reset the invite link?</h3>
                <p className="mb-3 mt-1">
                  The old link stops working right away, so friends who haven't joined need the new
                  one. Everyone already on the trip stays, with their votes.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    disabled={inviteMutation.isPending}
                    onClick={() => inviteMutation.mutate(true)}
                  >
                    {inviteMutation.isPending ? "Resetting" : "Reset link"}
                  </Button>
                  <Button variant="ghost" onClick={() => setResetting(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {isOwner && (
          <form onSubmit={handleAddCollaborator} className="border-t border-border pt-5">
            <Label htmlFor="email">Or add someone who has an account</Label>
            <Input
              id="email"
              type="email"
              autoComplete="off"
              placeholder="friend@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <div className="mt-3 flex gap-3">
              <Select value={role} onValueChange={(v: "editor" | "viewer") => setRole(v)}>
                <SelectTrigger className="flex-1" aria-label="What they can do">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="viewer">Can vote</SelectItem>
                  <SelectItem value="editor">Can edit the plan</SelectItem>
                </SelectContent>
              </Select>
              <Button
                type="submit"
                variant="outline"
                disabled={addMutation.isPending || !email.trim()}
              >
                {addMutation.isPending ? "Adding" : "Add"}
              </Button>
            </div>
          </form>
        )}

        <div>
          <h3>{isOwner ? "On this trip with you" : "On this trip"}</h3>
          {isLoading ? (
            <Still small label="Finding who's in" />
          ) : crewFailed && !collaborators ? (
            <Failed what="The list of who's in" onRetry={loadCrew} />
          ) : !collaborators?.length ? (
            <Empty trail title="No one yet" testId="crew-empty">
              Friends show up here once they open your invite link.
            </Empty>
          ) : (
            <ul className="rows">
              {collaborators.map((col: any) => {
                const colId = getCollaboratorUserId(col);
                return (
                  <li key={colId} className="flex flex-wrap items-center gap-x-3 py-2">
                    <span className="face" aria-hidden="true">
                      {(col.userId?.firstName?.charAt(0) || "G").toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1 basis-44">
                      <span className="block truncate font-semibold">
                        {[col.userId?.firstName, col.userId?.lastName].filter(Boolean).join(" ") ||
                          "Guest"}
                        {colId === String(user?.id || "") && " (you)"}
                      </span>
                      <span className="block truncate text-muted-foreground">
                        {col.out
                          ? "Out, votes don't count"
                          : col.role === "editor"
                            ? "Can edit the plan"
                            : "Can vote"}
                        {isOwner && col.userId?.email && `, ${col.userId.email}`}
                      </span>
                    </span>
                    {isOwner && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Mark ${col.userId?.firstName || "Guest"} ${col.out ? "as going" : "out"}`}
                        onClick={() => outMutation.mutate({ id: colId, out: !col.out })}
                        disabled={outMutation.isPending}
                      >
                        {col.out ? "Mark going" : "Mark out"}
                      </Button>
                    )}
                    {(isOwner || colId === myId) && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={
                          isOwner ? `Remove ${col.userId?.firstName || "Guest"}` : "Leave this trip"
                        }
                        onClick={() => {
                          if (isOwner) {
                            setRemoving({ id: colId, name: col.userId?.firstName || "this guest" });
                            return;
                          }
                          void askFirst({
                            title: "Leave this trip?",
                            body: "You'll lose access to it, and you won't be able to rejoin with this link.",
                            yes: "Leave the trip",
                            no: "Stay on it",
                          }).then((sure) => sure && removeMutation.mutate({ id: colId }));
                        }}
                        disabled={removeMutation.isPending}
                      >
                        {isOwner ? "Remove" : "Leave"}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {isOwner && !!left?.length && (
          <div data-testid="left-trip">
            <h3>Left or removed</h3>
            <p className="text-muted-foreground">The invite link doesn't work for them.</p>
            <ul className="rows">
              {left.map((l) => (
                <li key={l.id} className="flex items-center gap-x-3 py-2">
                  <span className="min-w-0 flex-1 truncate font-semibold">{l.name}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`Allow ${l.name} back`}
                    onClick={() => allowMutation.mutate(l)}
                    disabled={allowMutation.isPending}
                  >
                    Allow back
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
