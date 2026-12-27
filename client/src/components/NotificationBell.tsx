import { askFirst } from "@/lib/askFirst";
import { Still } from "@/components/page/PageParts";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Settings, X, CheckSquare, Square } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { apiRequest, apiRequestJson } from "@/lib/queryClient";
import { useSocket } from "@/hooks/useSocket";
import { showDesktopNotification } from "@/lib/push";
import { useToast } from "@/hooks/use-toast";
import { useLocation, useSearch } from "wouter";
import { DeviceAlerts, useDeviceAlerts } from "@/components/DeviceAlerts";
import { NotificationKinds } from "@/components/NotificationKinds";

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  message: string;
  link?: string;
  count?: number;
  read: boolean;
  createdAt: string;
}

type NotificationsPage = {
  notifications: NotificationItem[];
  unreadCount: number;
  hasMore?: boolean;
};

const FILTERS = ["all", "unread"] as const;
type Filter = (typeof FILTERS)[number];

function keyFor(filter: Filter) {
  return ["/api/v1/notifications", filter] as const;
}

function timeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function NotificationBell() {
  const queryClient = useQueryClient();
  const socketRef = useSocket();
  const [path, navigate] = useLocation();
  const search = useSearch();
  const location = search ? `${path}?${search}` : path;
  const alerts = useDeviceAlerts();
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const { data, isError, isPending, refetch } = useQuery<NotificationsPage>({
    queryKey: keyFor(filter),
    queryFn: async () => {
      const qs = filter === "unread" ? "?read=unread" : "";
      const res = await apiRequest("GET", `/api/v1/notifications${qs}`);
      // Cached as data, an error reads as "Nothing yet".
      if (!res.ok) throw new Error(`notifications ${res.status}`);
      return res.json();
    },
    // Cheap query, and read-state drifts between tabs/devices otherwise.
    refetchOnWindowFocus: true,
  });

  const notifications = data?.notifications ?? [];
  const unreadCount = data?.unreadCount ?? 0;
  const hasMore = data?.hasMore ?? false;

  // "All" and "Unread" are two SEPARATE react-query cache entries (the
  // filter is part of the key). Every mutation below used to patch only
  // whichever tab happened to be open at the moment — so a notification
  // that arrived (or got marked read) while "Unread" was the active tab
  // updated that cache but left "All"'s cache stale until its next
  // refetch, and vice versa. Live-reported: a new notification showed up
  // under Unread but not under All. Every event now updates both caches
  // unconditionally, whichever one is currently mounted or not.
  const patchAll = (updater: (prev: NotificationsPage | undefined) => NotificationsPage) => {
    for (const f of FILTERS) queryClient.setQueryData(keyFor(f), updater);
  };

  // Live push: a new notification (or a grouped bump) arrives over the
  // socket the instant it's created server-side. Further listeners keep
  // read-state and deletions in sync when another tab/device changes them.
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket) return;

    const onNotification = (notif: NotificationItem & { grouped?: boolean }) => {
      showDesktopNotification(notif, navigate);
      patchAll((prev) => {
        const list = prev?.notifications ?? [];
        if (notif.grouped) {
          const rest = list.filter((n) => n.id !== notif.id);
          return { ...prev, notifications: [notif, ...rest], unreadCount: prev?.unreadCount ?? 0 };
        }
        return {
          notifications: [notif, ...list],
          unreadCount: (prev?.unreadCount ?? 0) + 1,
          hasMore: prev?.hasMore ?? false,
        };
      });
      // The unread-only cache should never carry an already-read row, and a
      // freshly grouped bump is still unread — drop it back in there too.
      if (notif.grouped) {
        queryClient.setQueryData(keyFor("unread"), (prev: NotificationsPage | undefined) => {
          const list = prev?.notifications ?? [];
          if (list.some((n) => n.id === notif.id) || notif.read) return prev as NotificationsPage;
          return { ...(prev as NotificationsPage), notifications: [notif, ...list] };
        });
      }
      // One message for a burst; the bell keeps count.
      if (!notif.grouped) toast({ title: notif.title, description: notif.message });
    };

    const onRead = (payload: { id: string | "all" }) => {
      patchAll((prev) => {
        const list = prev?.notifications ?? [];
        if (payload.id === "all") {
          return {
            ...(prev as NotificationsPage),
            notifications: list.map((n) => ({ ...n, read: true })),
            unreadCount: 0,
          };
        }
        const wasUnread = list.some((n) => n.id === payload.id && !n.read);
        return {
          ...(prev as NotificationsPage),
          notifications: list.map((n) => (n.id === payload.id ? { ...n, read: true } : n)),
          unreadCount: wasUnread
            ? Math.max(0, (prev?.unreadCount ?? 1) - 1)
            : (prev?.unreadCount ?? 0),
        };
      });
      // A read item has no place in the unread-only list.
      queryClient.setQueryData(keyFor("unread"), (prev: NotificationsPage | undefined) => {
        const list = prev?.notifications ?? [];
        if (payload.id === "all")
          return { ...(prev as NotificationsPage), notifications: [], unreadCount: 0 };
        return {
          ...(prev as NotificationsPage),
          notifications: list.filter((n) => n.id !== payload.id),
        };
      });
    };

    const onDeleted = (payload: { id: string | string[] | "all" }) => {
      const ids =
        payload.id === "all" ? null : Array.isArray(payload.id) ? payload.id : [payload.id];
      patchAll((prev) => {
        const list = prev?.notifications ?? [];
        const kept = ids ? list.filter((n) => !ids.includes(n.id)) : [];
        const removedUnread = list.filter(
          (n) => (ids ? ids.includes(n.id) : true) && !n.read,
        ).length;
        return {
          ...(prev as NotificationsPage),
          notifications: kept,
          unreadCount: Math.max(0, (prev?.unreadCount ?? 0) - removedUnread),
        };
      });
    };

    socket.on("notification", onNotification);
    socket.on("notification-read", onRead);
    socket.on("notification-deleted", onDeleted);
    return () => {
      socket.off("notification", onNotification);
      socket.off("notification-read", onRead);
      socket.off("notification-deleted", onDeleted);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socketRef, queryClient, toast]);

  // The service worker asks before an alert, so this window doesn't say it twice.
  useEffect(() => {
    const sw = navigator.serviceWorker as ServiceWorkerContainer | undefined;
    const onAsk = (e: MessageEvent) => {
      if (e.data === "bell-on-screen") e.ports[0]?.postMessage(!!socketRef.current?.connected);
    };
    sw?.addEventListener("message", onAsk);
    return () => sw?.removeEventListener("message", onAsk);
  }, [socketRef]);

  // The list changes before the server answers; if it says no, show what's true.
  const settle = async (request: Promise<Response>, key = "/api/v1/notifications") => {
    const ok = await request.then(
      (res) => res.ok,
      () => false,
    );
    if (ok) return;
    toast({ title: "That didn't save", description: "Try again in a moment." });
    queryClient.invalidateQueries({ queryKey: [key] });
  };

  const markRead = async (id: string) => {
    patchAll((prev) => {
      const list = prev?.notifications ?? [];
      const wasUnread = list.some((n) => n.id === id && !n.read);
      return {
        ...(prev as NotificationsPage),
        notifications: list.map((n) => (n.id === id ? { ...n, read: true } : n)),
        unreadCount: wasUnread
          ? Math.max(0, (prev?.unreadCount ?? 1) - 1)
          : (prev?.unreadCount ?? 0),
      };
    });
    queryClient.setQueryData(keyFor("unread"), (prev: NotificationsPage | undefined) => ({
      ...(prev as NotificationsPage),
      notifications: (prev?.notifications ?? []).filter((n) => n.id !== id),
    }));
    await settle(apiRequest("POST", `/api/v1/notifications/${id}/read`));
  };

  const markAllRead = async () => {
    patchAll((prev) => ({
      ...(prev as NotificationsPage),
      notifications: (prev?.notifications ?? []).map((n) => ({ ...n, read: true })),
      unreadCount: 0,
    }));
    queryClient.setQueryData(keyFor("unread"), (prev: NotificationsPage | undefined) => ({
      ...(prev as NotificationsPage),
      notifications: [],
    }));
    await settle(apiRequest("POST", "/api/v1/notifications/read-all"));
  };

  // Notifications are never auto-cleared — these are the only paths that
  // remove one, and both require the user to explicitly ask for it.
  const deleteOne = async (id: string) => {
    patchAll((prev) => {
      const list = prev?.notifications ?? [];
      const removedUnread = list.some((n) => n.id === id && !n.read) ? 1 : 0;
      return {
        ...(prev as NotificationsPage),
        notifications: list.filter((n) => n.id !== id),
        unreadCount: Math.max(0, (prev?.unreadCount ?? 0) - removedUnread),
      };
    });
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    await settle(apiRequest("DELETE", `/api/v1/notifications/${id}`));
  };

  const deleteSelected = async () => {
    const ids = [...selected];
    if (ids.length === 0) return;
    patchAll((prev) => {
      const list = prev?.notifications ?? [];
      const removedUnread = list.filter((n) => ids.includes(n.id) && !n.read).length;
      return {
        ...(prev as NotificationsPage),
        notifications: list.filter((n) => !ids.includes(n.id)),
        unreadCount: Math.max(0, (prev?.unreadCount ?? 0) - removedUnread),
      };
    });
    setSelected(new Set());
    setSelectMode(false);
    await settle(apiRequest("POST", "/api/v1/notifications/delete", { ids }));
  };

  const clearAll = async () => {
    const sure = await askFirst({
      title: "Clear all your notifications?",
      body: "Every one goes, read or not, and they can't come back. Your trips don't change.",
      yes: "Clear them all",
      no: "Keep them",
    });
    if (!sure) return;
    patchAll(() => ({ notifications: [], unreadCount: 0, hasMore: false }));
    setSelected(new Set());
    setSelectMode(false);
    await settle(apiRequest("POST", "/api/v1/notifications/delete", {}));
  };

  const toggleSelected = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const loadMore = async () => {
    if (notifications.length === 0 || loadingMore) return;
    setLoadingMore(true);
    try {
      const oldest = notifications[notifications.length - 1];
      const page = await apiRequestJson(
        "GET",
        `/api/v1/notifications?before=${encodeURIComponent(oldest.createdAt)}${filter === "unread" ? "&read=unread" : ""}`,
      );
      queryClient.setQueryData(keyFor(filter), (prev: NotificationsPage | undefined) => ({
        ...(prev as NotificationsPage),
        notifications: [...(prev?.notifications ?? []), ...page.notifications],
        hasMore: page.hasMore,
      }));
    } catch (e: any) {
      toast({ title: "No more loaded", description: e?.message, variant: "destructive" });
    } finally {
      setLoadingMore(false);
    }
  };

  // Clicking used to mark-read-and-immediately-navigate, so the message
  // (clamped to 2 lines in the list) was never actually readable —
  // live-reported. Now the first click expands the row in place to show
  // the full text; a link only navigates from inside the expanded view,
  // as a separate, explicit action.
  const handleClick = (notif: NotificationItem) => {
    if (selectMode) return toggleSelected(notif.id);
    if (!notif.read) markRead(notif.id);
    setExpandedId((cur) => (cur === notif.id ? null : notif.id));
  };

  const handleOpen = (e: React.MouseEvent, link: string) => {
    e.stopPropagation();
    navigate(link);
    setOpen(false);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(open) => {
        setOpen(open);
        if (!open) {
          setSettingsOpen(false);
          setExpandedId(null);
          setSelectMode(false);
          setSelected(new Set());
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="btn btn-ghost btn-sm btn-icon relative"
          data-testid="button-notifications"
          aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}
        >
          <Bell aria-hidden />
          {unreadCount > 0 && (
            <span className="absolute right-0 top-0 min-w-5 rounded bg-foreground px-1 text-[0.8125rem] font-bold leading-5 text-background">
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={8}
        className="flex max-h-[min(34rem,calc(100dvh-9rem))] w-[min(26rem,calc(100vw-1rem))] flex-col overflow-hidden p-0"
      >
        <div className="flex items-center justify-between pl-5 pr-2 pt-3">
          <h2 className="text-[2.25rem]">Notifications</h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm btn-icon"
            onClick={() => setSettingsOpen((v) => !v)}
            aria-label="Notification settings"
            aria-expanded={settingsOpen}
          >
            <Settings aria-hidden />
          </button>
        </div>

        {!settingsOpen && !selectMode && (
          <div className="tabline px-5">
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                className="capitalize"
              >
                {f}
                {f === "unread" && unreadCount > 0 ? ` (${unreadCount})` : ""}
              </button>
            ))}
          </div>
        )}

        {settingsOpen && (
          <div className="min-h-0 overflow-y-auto border-t border-border px-5 py-4">
            <DeviceAlerts />
            <p className="mb-1 mt-4 font-semibold">Notify me about</p>
            <NotificationKinds />
          </div>
        )}

        {!settingsOpen && alerts.known && !alerts.on && alerts.setup !== "unsupported" && (
          <div className="alerts-off" data-testid="alerts-off">
            <p>Alerts are off on this device.</p>
            <button type="button" className="btn btn-sm" onClick={() => setSettingsOpen(true)}>
              {alerts.setup === "ready" ? "Turn on" : "How to turn on"}
            </button>
          </div>
        )}

        <div className={`rows flex-1 overflow-y-auto ${settingsOpen ? "hidden" : ""}`}>
          {isError && !data ? (
            <div role="alert" className="px-5 py-10">
              <p>Your notifications didn't load.</p>
              <Button variant="outline" className="mt-3" onClick={() => refetch()}>
                Try again
              </Button>
            </div>
          ) : isPending ? (
            <Still small label="Getting your notifications" />
          ) : notifications.length === 0 ? (
            <p className="px-5 py-10 text-muted-foreground">
              {filter === "unread"
                ? "Nothing new. You've read everything."
                : "Nothing yet. Votes, joins and changes to your trips show up here."}
            </p>
          ) : (
            notifications.map((notif) => {
              const isExpanded = expandedId === notif.id;
              const isSelected = selected.has(notif.id);
              return (
                <div key={notif.id} className="flex items-start gap-1 pl-5 pr-2">
                  <div className="min-w-0 flex-1 py-3">
                    <button
                      type="button"
                      onClick={() => handleClick(notif)}
                      aria-expanded={selectMode ? undefined : isExpanded}
                      aria-pressed={selectMode ? isSelected : undefined}
                      className="flex w-full items-start gap-3 text-left"
                    >
                      {selectMode &&
                        (isSelected ? (
                          <CheckSquare aria-hidden className="mt-0.5 h-5 w-5 shrink-0" />
                        ) : (
                          <Square aria-hidden className="mt-0.5 h-5 w-5 shrink-0" />
                        ))}
                      <span className="min-w-0">
                        <span className={notif.read ? "" : "font-bold"}>
                          {notif.title}
                          {(notif.count ?? 1) > 1 && ` (${notif.count} changes)`}
                          {!notif.read && <span className="sr-only"> (unread)</span>}
                        </span>
                        <span
                          className={`block text-[0.9375rem] text-muted-foreground ${isExpanded ? "" : "line-clamp-2"}`}
                        >
                          {notif.message}
                        </span>
                        <span className="block text-sm text-muted-foreground">
                          {timeAgo(notif.createdAt)}
                        </span>
                      </span>
                    </button>
                    {/* Offering "Open" for the page you're on looks broken. */}
                    {isExpanded &&
                      notif.link &&
                      !selectMode &&
                      (notif.link === location ? (
                        <p className="mt-1 text-sm text-muted-foreground">You're on this page.</p>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => handleOpen(e, notif.link!)}
                          className="btn btn-sm mt-2"
                        >
                          Open
                        </button>
                      ))}
                  </div>
                  {!selectMode && (
                    <button
                      type="button"
                      onClick={() => deleteOne(notif.id)}
                      aria-label="Delete notification"
                      className="btn btn-ghost btn-sm btn-icon mt-1"
                    >
                      <X aria-hidden />
                    </button>
                  )}
                </div>
              );
            })
          )}
          {hasMore && notifications.length > 0 && (
            <button
              type="button"
              onClick={loadMore}
              disabled={loadingMore}
              className="min-h-12 w-full font-semibold"
            >
              {loadingMore ? "Getting more" : "Load more"}
            </button>
          )}
        </div>

        {notifications.length > 0 && !settingsOpen && (
          <div className="flex flex-wrap items-center gap-1 border-t border-border px-2 py-1">
            {selectMode ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={deleteSelected}
                disabled={selected.size === 0}
              >
                Delete {selected.size || ""}
              </button>
            ) : (
              <>
                {unreadCount > 0 && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={markAllRead}>
                    Mark all read
                  </button>
                )}
                <button type="button" className="btn btn-ghost btn-sm" onClick={clearAll}>
                  Clear all
                </button>
              </>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm ml-auto"
              onClick={() => {
                setSelectMode((v) => !v);
                setSelected(new Set());
                setExpandedId(null);
              }}
            >
              {selectMode ? "Cancel" : "Select"}
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
