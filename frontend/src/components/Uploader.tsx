import { useRef, useState } from "react";
import { ImageUp, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PRIVACY_PATH, TERMS_PATH } from "@/site";

interface DropZoneProps {
  /** What the photo is, for screen readers. */
  label: string;
  onFile: (file: File) => void;
  busy: boolean;
  cutout: string | null;
  /** A small drop area with a short button, for the optional extra views. */
  compact?: boolean;
}

/** Click or drop a photo here; shows the cut-out once there is one. */
export function DropZone({
  label,
  onFile,
  busy,
  cutout,
  compact = false,
}: DropZoneProps) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  function pick(files: FileList | null) {
    const f = files?.[0];
    if (f) onFile(f);
  }

  const browse = () => !busy && input.current?.click();

  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          pick(e.target.files);
          e.target.value = "";
        }}
      />
      <div
        role="button"
        tabIndex={0}
        aria-label={`Upload a photo: ${label}`}
        onClick={browse}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && browse()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (!busy) pick(e.dataTransfer.files);
        }}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed text-center transition-colors outline-none",
          "hover:border-primary/50 hover:bg-muted/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
          compact ? "min-h-28 gap-2 p-2" : "min-h-40 gap-3 p-4",
          over && "border-primary bg-muted",
          busy && "cursor-wait opacity-70",
        )}
      >
        {cutout ? (
          <img
            src={cutout}
            alt={`Detected outline: ${label}`}
            className={cn("rounded-md", compact ? "max-h-28" : "max-h-64")}
          />
        ) : compact ? null : (
          <div className="flex size-12 items-center justify-center rounded-full bg-muted">
            {busy ? (
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            ) : (
              <ImageUp className="size-6 text-muted-foreground" />
            )}
          </div>
        )}
        <div className="flex flex-col items-center gap-2">
          {!cutout && !compact && (
            <p className="text-sm text-muted-foreground">
              Drop a photo here, or
            </p>
          )}
          <Button
            type="button"
            variant={cutout ? "outline" : compact ? "secondary" : "default"}
            size="sm"
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              browse();
            }}
          >
            {busy ? <Loader2 className="animate-spin" /> : <ImageUp />}
            {busy
              ? compact
                ? "Working…"
                : "Processing…"
              : cutout
                ? compact
                  ? "Replace"
                  : "Use another photo"
                : compact
                  ? "Add"
                  : "Choose photo"}
          </Button>
        </div>
      </div>
    </>
  );
}

interface Props {
  onFile: (file: File) => void;
  busy: boolean;
  cutout: string | null;
}

export default function Uploader({ onFile, busy, cutout }: Props) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Photo</CardTitle>
        <CardDescription>A side view of one object works best.</CardDescription>
      </CardHeader>
      <CardContent>
        <DropZone
          label="side view"
          onFile={onFile}
          busy={busy}
          cutout={cutout}
        />
        <p className="mt-3 text-xs text-muted-foreground">
          Photos are deleted automatically 6 hours after last use.{" "}
          <a
            href={PRIVACY_PATH}
            className="underline underline-offset-4 hover:text-foreground"
          >
            Privacy
          </a>{" "}
          ·{" "}
          <a
            href={TERMS_PATH}
            className="underline underline-offset-4 hover:text-foreground"
          >
            Terms
          </a>
        </p>
      </CardContent>
    </Card>
  );
}
