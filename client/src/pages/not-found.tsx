import { Link } from "wouter";
import { PageHead } from "@/components/page/PageParts";
import { WithMenu } from "@/components/page/PublicPage";
import { RoomNotice } from "@/components/room/RoomParts";

const TITLE = "Wrong turn";
const BODY = "This page doesn't exist, or it has moved.";

export default function NotFound() {
  const back = (href: string) => (
    <Link href={href} className="btn btn-main">
      Back to TripMate
    </Link>
  );
  return (
    <WithMenu
      visitor={<RoomNotice plain testId="not-found" title={TITLE} body={BODY} action={back("/")} />}
    >
      <div data-testid="not-found">
        <PageHead title={TITLE} actions={back("/app/home")}>
          {BODY}
        </PageHead>
      </div>
    </WithMenu>
  );
}
