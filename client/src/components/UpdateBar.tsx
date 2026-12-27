import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { X } from "lucide-react";
import { pressUpdate, useAppUpdate } from "@/lib/appUpdate";
import "./updateBar.css";

/** Offers a new version while going in by itself would interrupt something. */
export function UpdateBar() {
  const { ready, note } = useAppUpdate();
  const [closed, setClosed] = useState(false);
  const [location] = useLocation();
  useEffect(() => setClosed(false), [location]);
  if (!ready || closed) return null;
  return (
    <div className="update-bar" role="status" data-testid="update-bar">
      <p>{note || "New version ready"}</p>
      <button type="button" className="btn btn-main btn-sm" onClick={pressUpdate}>
        Update
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm btn-icon"
        aria-label="Not now"
        onClick={() => setClosed(true)}
      >
        <X aria-hidden />
      </button>
    </div>
  );
}
