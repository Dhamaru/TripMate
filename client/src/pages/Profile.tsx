import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { Empty, Field, PageHead } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import {
  desktopNotificationsEnabled,
  disablePushNotifications,
  enablePushNotifications,
  getCurrentPushSubscription,
  isDesktopApp,
  isPushSupported,
  setDesktopNotifications,
} from "@/lib/push";
import { apiRequest, apiRequestJson, getCsrfToken } from "@/lib/queryClient";
import type { User } from "@shared/schema";
import { NAME_MAX } from "@shared/constants";
import "./profile.css";

/** A setting: what it is on one side, its control on the other. */
function Setting({ title, body, children }: { title: string; body: string; children: ReactNode }) {
  return (
    <div className="setting">
      <div>
        <h3>{title}</h3>
        <p>{body}</p>
      </div>
      {children}
    </div>
  );
}

function Choices({
  label,
  hint,
  options,
  chosen,
  onToggle,
}: {
  label: string;
  hint?: string;
  options: string[];
  chosen: string[];
  onToggle: (value: string) => void;
}) {
  return (
    <fieldset>
      <legend className="font-semibold">{label}</legend>
      {hint && <p className="text-muted-foreground">{hint}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {options.map((opt) => (
          <button
            key={opt}
            type="button"
            className="btn btn-sm"
            aria-pressed={chosen.includes(opt)}
            onClick={() => onToggle(opt)}
          >
            {opt}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export default function Profile() {
  const { user, logout } = useAuth();
  const { toast } = useToast();
  const [, navigate] = useLocation();

  const isGuest = !!user?.isGuest;

  const queryClient = useQueryClient();
  // Never fetch real user data for a guest — they have no profile, and the
  // cache may still contain a previous user's personal details.
  const { data: userData } = useQuery<User>({
    queryKey: ["/api/v1/auth/user"],
    enabled: !isGuest,
  });

  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState<boolean>(false);
  const [pushEnabled, setPushEnabled] = useState<boolean>(false);
  const [pushBusy, setPushBusy] = useState<boolean>(false);
  const pushSupported = useMemo(() => isPushSupported(), []);
  const desktopApp = useMemo(() => isDesktopApp(), []);
  useEffect(() => {
    if (desktopApp) setPushEnabled(desktopNotificationsEnabled());
    if (!pushSupported) return;
    getCurrentPushSubscription()
      .then((sub) => setPushEnabled(!!sub))
      .catch(() => {});
  }, [pushSupported]);
  const togglePush = async (checked: boolean) => {
    setPushBusy(true);
    try {
      if (desktopApp) {
        if ((await setDesktopNotifications(checked)) === "denied") {
          toast({
            title: "Notifications are blocked",
            description:
              "Windows blocked notifications for TripMate. Allow them in Settings > System > Notifications, then try again.",
            variant: "destructive",
          });
          return;
        }
        setPushEnabled(checked);
        toast({ title: checked ? "Notifications on" : "Notifications off" });
        return;
      }
      if (checked) {
        const result = await enablePushNotifications();
        if (result.ok) {
          setPushEnabled(true);
          toast({ title: "Notifications on" });
        } else {
          const reasons: Record<typeof result.reason, string> = {
            denied: "Notification permission was denied. Allow it in your browser's site settings.",
            "prompt-dismissed":
              "The notification prompt was dismissed. Allow notifications in your browser's site settings, then try again.",
            "not-configured": "Push notifications aren't set up on the server yet.",
            "not-supported": "Your browser doesn't support push notifications.",
            "no-service-worker":
              "The app's background worker isn't running. Reload the page (Ctrl+Shift+R) and try again.",
            "push-service":
              'Your browser\'s push service refused the request. In Brave, enable "Use Google services for push messaging"; otherwise try Chrome, Edge or Firefox.',
            "private-window":
              "Push notifications don't work in private/incognito windows. Open TripMate in a normal window and try again.",
            server: "We couldn't save your device. Please try again in a moment.",
          };
          const reason = reasons[result.reason];
          if (result.detail) console.warn("[push] enable failed:", result.reason, result.detail);
          toast({
            title: "Notifications are still off",
            description: reason,
            variant: "destructive",
          });
        }
      } else {
        await disablePushNotifications();
        setPushEnabled(false);
        toast({ title: "Notifications off" });
      }
    } catch {
      toast({
        title: "That didn't change",
        description: "Try again in a moment.",
        variant: "destructive",
      });
    } finally {
      setPushBusy(false);
    }
  };
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string>("");
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadStatus, setUploadStatus] = useState<string>("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      setUploadStatus("Uploading");
      setIsUploading(true);
      setUploadProgress(0);
      const fd = new FormData();
      fd.append("image", file);

      const xhr = new XMLHttpRequest();
      const url = "/api/v1/auth/user/avatar";
      return await new Promise((resolve, reject) => {
        xhr.open("POST", url);
        // Raw XHR bypasses apiRequest()'s automatic X-CSRF-Token attachment
        // (needed here instead of fetch for upload-progress events) — without
        // this header the server's CSRF middleware 403s every upload.
        const csrfToken = getCsrfToken();
        if (csrfToken) xhr.setRequestHeader("X-CSRF-Token", csrfToken);
        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable) {
            const percent = Math.round((evt.loaded / evt.total) * 100);
            setUploadProgress(percent);
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              const json = JSON.parse(xhr.responseText);
              resolve(json);
            } catch (e) {
              resolve({});
            }
          } else {
            reject(new Error(xhr.responseText || "Upload failed"));
          }
        };
        xhr.onerror = () => reject(new Error("Network error"));
        xhr.send(fd);
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/auth/user"] });
      toast({ title: "Photo updated" });
      setUploadStatus("Upload complete");
      setIsUploading(false);
      setUploadProgress(100);
      setLocalPreviewUrl("");
    },
    onError: () => {
      toast({
        title: "Photo not uploaded",
        description: "Try again, or pick a smaller one.",
        variant: "destructive",
      });
      setUploadStatus("Upload failed");
      setIsUploading(false);
      setUploadProgress(0);
    },
  });

  const passwordMutation = useMutation({
    mutationFn: (data: any) => apiRequestJson("PUT", "/api/v1/auth/change-password", data),
    onSuccess: () => {
      toast({ title: "Password changed" });
      (document.getElementById("currentPassword") as HTMLInputElement).value = "";
      (document.getElementById("newPassword") as HTMLInputElement).value = "";
    },
    onError: (err: any) => {
      toast({
        title: "Password not changed",
        description: err.message || "Try again in a moment.",
        variant: "destructive",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (data: any) => apiRequestJson("POST", "/api/v1/auth/delete-account", data),
    onSuccess: async () => {
      toast({ title: "Account deleted" });
      await logout();
      navigate("/");
    },
    onError: (err: any) => {
      toast({
        title: "Account not deleted",
        description: err.message || "Try again in a moment.",
        variant: "destructive",
      });
    },
  });

  const profileMutation = useMutation({
    mutationFn: async (payload: Partial<User>) => {
      // Was a raw fetch(), which skips apiRequest()'s automatic
      // X-CSRF-Token header — every save 403'd with "Invalid CSRF token"
      // in production, where CSRF protection is on by default.
      const res = await apiRequest("PUT", "/api/v1/auth/user", {
        firstName: payload.firstName,
        lastName: payload.lastName,
        phoneNumber: (payload as any).phoneNumber,
        dietaryPreferences: (payload as any).dietaryPreferences,
        cuisinePreferences: (payload as any).cuisinePreferences,
      });
      if (!res.ok) throw new Error("Failed to update profile");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/auth/user"] });
      toast({ title: "Changes saved" });
    },
    onError: () => {
      toast({
        title: "Changes not saved",
        description: "Try again in a moment.",
        variant: "destructive",
      });
    },
  });

  const firstName = userData?.firstName ?? "";
  const lastName = userData?.lastName ?? "";
  const email = userData?.email ?? "";
  const profileImageUrl = localPreviewUrl || userData?.avatar || userData?.profileImageUrl || "";
  const phoneNumber = (userData as any)?.phoneNumber ?? "";
  const memberSince = useMemo(() => {
    const raw = (userData as any)?.createdAt;
    if (!raw) return "";
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  }, [userData]);

  const [countryCode, setCountryCode] = useState<string>("");
  const [phoneLocal, setPhoneLocal] = useState<string>("");
  const [phoneError, setPhoneError] = useState<string>("");

  // dietaryPreferences already existed on the user model and was read/
  // written by the Atlas chatbot's own tool calls, but had no UI here —
  // setting it required typing "I'm vegetarian" into chat and hoping the
  // right tool fired. cuisinePreferences is new, same treatment.
  const [dietaryPreferences, setDietaryPreferences] = useState<string[]>([]);
  const [cuisinePreferences, setCuisinePreferences] = useState<string[]>([]);
  useEffect(() => {
    setDietaryPreferences((userData as any)?.dietaryPreferences || []);
    setCuisinePreferences((userData as any)?.cuisinePreferences || []);
  }, [userData]);
  const toggleChip = (list: string[], setList: (v: string[]) => void, value: string) => {
    setList(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  };
  const DIETARY_OPTIONS = ["Vegetarian", "Vegan", "Non-Vegetarian", "Jain", "Halal", "Gluten-Free"];
  const CUISINE_OPTIONS = [
    "North Indian",
    "South Indian",
    "Chinese",
    "Continental",
    "Italian",
    "Mexican",
    "Thai",
    "Mediterranean",
  ];

  useEffect(() => {
    const match = (phoneNumber || "").match(/^\+?(\d{1,3})\s*(\d{4,})$/);
    if (match) {
      setCountryCode(match[1]);
      setPhoneLocal(match[2]);
    } else {
      setCountryCode("");
      setPhoneLocal("");
    }
    setPhoneError("");
  }, [phoneNumber]);

  const validatePhone = (code: string, local: string) => {
    const digitsOnly = local.replace(/\D/g, "");
    if (!digitsOnly) return "";
    if (!code) return "Pick your country code.";
    if (digitsOnly.length < 6 || digitsOnly.length > 15) return "Enter 6 to 15 digits.";
    return "";
  };

  useEffect(() => {
    setPhoneError(validatePhone(countryCode, phoneLocal));
  }, [countryCode, phoneLocal]);

  const fullPhone = useMemo(
    () => `+${countryCode} ${phoneLocal.replace(/\D/g, "")}`,
    [countryCode, phoneLocal],
  );

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    if (phoneError) {
      toast({ title: "Check your phone number", description: phoneError, variant: "destructive" });
      return;
    }
    const payload: any = {
      firstName: String(form.get("firstName")).trim(),
      lastName: String(form.get("lastName")).trim(),
      email: String(form.get("email")).trim(),
      dietaryPreferences,
      cuisinePreferences,
    };
    // Emptied on purpose means take it off.
    payload.phoneNumber = phoneLocal.trim() ? fullPhone : "";
    profileMutation.mutate(payload);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const allowed = ["image/jpeg", "image/jpg", "image/png", "image/gif", "image/webp"];
      const maxSize = 5 * 1024 * 1024; // 5MB
      if (!allowed.includes(file.type) || file.size > maxSize) {
        toast({
          title: "That file won't work",
          description: "Pick a JPEG, PNG, GIF or WEBP up to 5MB.",
          variant: "destructive",
        });
        e.currentTarget.value = "";
        setLocalPreviewUrl("");
        return;
      }
      const url = URL.createObjectURL(file);
      setLocalPreviewUrl(url);
      navigate(`/app/profile/crop?src=${encodeURIComponent(url)}`);
      e.currentTarget.value = "";
    }
  };

  const openFileDialog = () => {
    fileInputRef.current?.click();
  };

  const exportData = async () => {
    setIsExporting(true);
    try {
      const res = await apiRequest("GET", "/api/v1/auth/user/export");
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `tripmate-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast({
        title: "Nothing downloaded",
        description: "Try again in a moment.",
        variant: "destructive",
      });
    } finally {
      setIsExporting(false);
    }
  };
  const getLatestVersion = async () => {
    setIsCheckingUpdate(true);
    try {
      const regs = (await navigator.serviceWorker?.getRegistrations()) ?? [];
      await Promise.all(regs.map((r) => r.unregister()));
      if (window.caches) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {
      /* still reload — a plain reload alone often picks up the new build */
    }
    toast({ title: "Getting the latest version" });
    setTimeout(() => window.location.reload(), 500);
  };
  const disconnectGoogle = async () => {
    try {
      const res = await apiRequest("POST", "/api/v1/auth/google/disconnect");
      if (res.ok) {
        queryClient.invalidateQueries({ queryKey: ["/api/v1/auth/user"] });
        toast({ title: "Google disconnected" });
      } else {
        toast({
          title: "Google is still connected",
          description: "Try again in a moment.",
          variant: "destructive",
        });
      }
    } catch {
      toast({
        title: "Google is still connected",
        description: "Check your connection.",
        variant: "destructive",
      });
    }
  };

  if (isGuest) {
    return (
      <div className="page">
        <Empty
          title="You're here as a guest"
          action={
            <div className="flex flex-wrap gap-3">
              <Link href="/signup" className="btn btn-main">
                Create an account
              </Link>
              <Link href="/signin" className="btn">
                Sign in
              </Link>
            </div>
          }
        >
          Make a free account to keep your trips and open them on any device.
        </Empty>
      </div>
    );
  }

  // Google accounts and guests have no password, so the server asks for a
  // typed DELETE instead.
  const hasPassword = !userData?.googleConnected && !userData?.isGuest;

  return (
    <div className="page">
      <div className="split">
        <header className="profile-head split-stay">
          <div className="profile-photo">
            {profileImageUrl ? (
              <img src={profileImageUrl} alt="Your photo" />
            ) : (
              <span aria-hidden="true">{(firstName || email || "?")[0].toUpperCase()}</span>
            )}
          </div>
          <PageHead title={firstName || "Profile"}>
            {email}
            {memberSince && (
              <>
                <br />
                Here since {memberSince}
              </>
            )}
          </PageHead>
          <div className="flex flex-wrap gap-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="hidden"
              id="avatar-input"
              aria-label="Profile photo"
            />
            <Button
              type="button"
              onClick={openFileDialog}
              variant="outline"
              size="sm"
              disabled={isUploading}
            >
              {isUploading ? "Uploading" : profileImageUrl ? "Change photo" : "Add a photo"}
            </Button>
            {profileImageUrl && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  navigate(`/app/profile/crop?src=${encodeURIComponent(profileImageUrl)}`)
                }
              >
                Crop
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                await logout();
                navigate("/");
              }}
            >
              Sign out
            </Button>
          </div>
          {isUploading && (
            <div aria-live="polite">
              <div className="meter">
                <span style={{ width: `${uploadProgress}%` }} />
              </div>
              <p className="mt-1">
                {uploadStatus}, {uploadProgress}%
              </p>
            </div>
          )}
        </header>

        <div className="profile-body">
          <section>
            <h2>About you</h2>
            <form
              key={userData?._id ?? userData?.email ?? "loading"}
              onSubmit={handleSubmit}
              className="mt-4 grid gap-5"
            >
              <div className="trip-form-pair">
                <Field id="profile-first-name" label="First name">
                  <Input
                    key={`first-${firstName}`}
                    id="profile-first-name"
                    name="firstName"
                    autoComplete="given-name"
                    required
                    maxLength={NAME_MAX}
                    defaultValue={firstName}
                  />
                </Field>
                <Field id="profile-last-name" label="Last name">
                  <Input
                    key={`last-${lastName}`}
                    id="profile-last-name"
                    name="lastName"
                    autoComplete="family-name"
                    maxLength={NAME_MAX}
                    defaultValue={lastName}
                  />
                </Field>
              </div>
              <Field id="profile-email" label="Email" hint="This is how you sign in.">
                <Input id="profile-email" name="email" defaultValue={email} readOnly />
              </Field>
              <Field id="profile-phone" label="Phone" error={phoneError}>
                <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-2.5">
                  <Select value={countryCode} onValueChange={setCountryCode}>
                    <SelectTrigger aria-label="Country code">
                      <SelectValue placeholder="Code" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="91">+91 India</SelectItem>
                      <SelectItem value="1">+1 US</SelectItem>
                      <SelectItem value="44">+44 UK</SelectItem>
                      <SelectItem value="61">+61 Australia</SelectItem>
                      <SelectItem value="65">+65 Singapore</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    id="profile-phone"
                    type="tel"
                    value={phoneLocal}
                    onChange={(e) => setPhoneLocal(e.target.value)}
                    aria-invalid={!!phoneError}
                  />
                </div>
              </Field>
              <Choices
                label="What you eat"
                options={DIETARY_OPTIONS}
                chosen={dietaryPreferences}
                onToggle={(v) => toggleChip(dietaryPreferences, setDietaryPreferences, v)}
              />
              <Choices
                label="Food you like"
                hint="Atlas uses this when it suggests places to eat."
                options={CUISINE_OPTIONS}
                chosen={cuisinePreferences}
                onToggle={(v) => toggleChip(cuisinePreferences, setCuisinePreferences, v)}
              />
              <Button
                type="submit"
                className="justify-self-start"
                disabled={!userData || profileMutation.isPending || !!phoneError}
              >
                {profileMutation.isPending ? "Saving" : "Save changes"}
              </Button>
            </form>
          </section>

          <section>
            <h2>Signing in</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget as HTMLFormElement & {
                  currentPassword: { value: string };
                  newPassword: { value: string };
                };
                passwordMutation.mutate({
                  currentPassword: form.currentPassword.value,
                  newPassword: form.newPassword.value,
                });
              }}
              className="mb-6 mt-4 grid gap-5"
            >
              <div className="trip-form-pair">
                <Field id="currentPassword" label="Current password">
                  <Input
                    type="password"
                    id="currentPassword"
                    name="currentPassword"
                    autoComplete="current-password"
                    required
                  />
                </Field>
                <Field id="newPassword" label="New password">
                  <Input
                    type="password"
                    id="newPassword"
                    name="newPassword"
                    autoComplete="new-password"
                    required
                  />
                </Field>
              </div>
              <Button
                type="submit"
                variant="outline"
                className="justify-self-start"
                disabled={passwordMutation.isPending}
              >
                {passwordMutation.isPending ? "Changing" : "Change password"}
              </Button>
            </form>
            <Setting
              title="Google"
              body={
                userData?.googleConnected ? "Connected to your account." : "Sign in with one tap."
              }
            >
              {userData?.googleConnected ? (
                <Button variant="outline" onClick={disconnectGoogle}>
                  Disconnect
                </Button>
              ) : (
                <a href="/api/v1/auth/google" className="btn">
                  Connect
                </a>
              )}
            </Setting>
            <Setting title="Signed-in devices" body="See where your account is open.">
              <Link href="/app/sessions" className="btn">
                See devices
              </Link>
            </Setting>
          </section>

          <section>
            <h2>This app</h2>
            <div className="mt-4">
              {(pushSupported || desktopApp) && (
                <Setting
                  title="Notifications"
                  body={
                    desktopApp
                      ? "Trip changes and reminders while the app is open, even in the background."
                      : "Trip changes and reminders on this device, even when TripMate is closed."
                  }
                >
                  <Switch
                    checked={pushEnabled}
                    disabled={pushBusy}
                    onCheckedChange={togglePush}
                    aria-label="Notifications"
                  />
                </Setting>
              )}
              <Setting
                title="Looks out of date?"
                body="Clears what's saved and loads the latest version."
              >
                <Button variant="outline" disabled={isCheckingUpdate} onClick={getLatestVersion}>
                  {isCheckingUpdate ? "Updating" : "Get the latest"}
                </Button>
              </Setting>
              <Setting
                title="Your data"
                body="Trips, journal, packing lists and account details in one file."
              >
                <Button variant="outline" disabled={isExporting} onClick={exportData}>
                  {isExporting ? "Preparing" : "Download"}
                </Button>
              </Setting>
            </div>
          </section>

          <section>
            <h2>Delete your account</h2>
            <p className="mt-2 text-muted-foreground">
              Your trips, journal and lists go with it. You can't undo this.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (
                  !window.confirm("Delete your account and everything in it? You can't undo this.")
                )
                  return;
                const form = e.currentTarget as HTMLFormElement & {
                  deletePassword?: { value: string };
                  deleteConfirm?: { value: string };
                };
                deleteMutation.mutate(
                  hasPassword
                    ? { password: form.deletePassword?.value || "" }
                    : { confirm: form.deleteConfirm?.value || "" },
                );
              }}
              className="mt-4 grid max-w-md gap-4"
            >
              <Field
                id="profile-delete-confirm"
                label={hasPassword ? "Your password" : "Type DELETE"}
              >
                {hasPassword ? (
                  <Input
                    id="profile-delete-confirm"
                    type="password"
                    name="deletePassword"
                    autoComplete="current-password"
                    required
                  />
                ) : (
                  <Input
                    id="profile-delete-confirm"
                    name="deleteConfirm"
                    autoComplete="off"
                    pattern="DELETE"
                    title="Type DELETE in capital letters"
                    required
                  />
                )}
              </Field>
              <Button
                type="submit"
                variant="outline"
                className="justify-self-start"
                disabled={deleteMutation.isPending}
              >
                {deleteMutation.isPending ? "Deleting" : "Delete my account"}
              </Button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
