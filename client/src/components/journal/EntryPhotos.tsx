import { useState } from "react";
import { X } from "lucide-react";
import { Label } from "@/components/ui/label";
import "./journal.css";

interface EntryPhotosProps {
  chosen: FileList | null;
  onChoose: (files: FileList | null) => void;
  kept: string[];
  onKeep: (photos: string[]) => void;
}

/** Add photos to an entry and drop ones it already has. */
export function EntryPhotos({ chosen, onChoose, kept, onKeep }: EntryPhotosProps) {
  // The file behind a saved photo can be gone from the server.
  const [missing, setMissing] = useState<Set<string>>(new Set());
  return (
    <div>
      <Label htmlFor="journal-photos">Photos</Label>
      <input
        id="journal-photos"
        type="file"
        multiple
        accept="image/*"
        onChange={(e) => onChoose(e.target.files)}
        className="photo-input"
      />
      {chosen && chosen.length > 0 && (
        <ul className="mt-2 text-muted-foreground">
          {Array.from(chosen).map((file, i) => (
            <li key={i} className="truncate">
              {file.name}
            </li>
          ))}
        </ul>
      )}
      {kept.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2.5">
          {kept.map((photo, i) => (
            <li key={i} className="photo-thumb">
              {missing.has(photo) ? (
                <span>Missing</span>
              ) : (
                <img
                  src={photo}
                  alt={`Photo ${i + 1}`}
                  onError={() => setMissing((prev) => new Set(prev).add(photo))}
                />
              )}
              <button
                type="button"
                onClick={() => onKeep(kept.filter((_, at) => at !== i))}
                aria-label={`Remove photo ${i + 1}`}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
