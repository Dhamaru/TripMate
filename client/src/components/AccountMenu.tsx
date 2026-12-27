import { Link } from "wouter";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "@/hooks/use-toast";

/** Your photo, or your initial. */
export function Face() {
  const { user } = useAuth();
  return (
    <Avatar className="h-9 w-9">
      <AvatarImage src={user?.profileImageUrl} alt="" />
      <AvatarFallback>{user?.firstName?.[0]?.toUpperCase() || "U"}</AvatarFallback>
    </Avatar>
  );
}

/** For people with an account. Guests have no account to manage. */
export default function AccountMenu(): JSX.Element | null {
  const { logout } = useAuth();
  const signOut = () =>
    logout().catch(() =>
      toast({
        title: "We couldn't finish signing you out",
        description: "Check your connection, open TripMate again and sign out there.",
        variant: "destructive",
      }),
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="grid h-11 w-11 place-items-center rounded-full"
        aria-label="Your account"
        data-testid="button-account"
      >
        <Face />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem asChild>
          <Link href="/app/profile">Profile</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/app/trips">My trips</Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void signOut()}>Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
