import { toast } from "@/hooks/use-toast";
import { useAuthStore } from "@/store/authStore";

/** Never throws: this device is signed out either way, so say what's left to do. */
const signOutAndTell = () =>
  useAuthStore
    .getState()
    .signOut()
    .catch(() => {
      toast({
        title: "We couldn't finish signing you out",
        description: "Check your connection, open TripMate again and sign out there.",
        variant: "destructive",
      });
    });

export function useAuth() {
  const { user, isAuthenticated, isLoading } = useAuthStore();

  return {
    user,
    logout: signOutAndTell,
    isAuthenticated,
    isLoading,
    signIn: useAuthStore.getState().signIn,
    signUp: useAuthStore.getState().signUp,
    guestSignIn: useAuthStore.getState().guestSignIn,
  };
}
