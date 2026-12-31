import { Link } from "wouter";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/useAuth";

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
        <DropdownMenuItem onSelect={() => void logout()}>Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
