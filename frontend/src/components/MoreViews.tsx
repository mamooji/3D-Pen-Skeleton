import { ArrowLeftRight, X } from "lucide-react";
import { DropZone } from "./Uploader";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export type ViewKind = "front" | "top";

interface Props {
  previews: Record<ViewKind, string | null>;
  busy: Record<ViewKind, boolean>;
  onFile: (kind: ViewKind, file: File) => void;
  onRemove: (kind: ViewKind) => void;
  /** The top photo's ends are swapped, because the object faces the other way in it. */
  topFlip: boolean;
  onFlip: () => void;
}

const SLOTS: { kind: ViewKind; title: string; label: string }[] = [
  { kind: "front", title: "Front", label: "front view" },
  { kind: "top", title: "Top", label: "top view" },
];

/** Optional front and top photos of the same object, which set its real width. */
export default function MoreViews({
  previews,
  busy,
  onFile,
  onRemove,
  topFlip,
  onFlip,
}: Props) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>More views (optional)</CardTitle>
        <CardDescription>
          Straight-on photos of the same object, for boxy things like cars. The
          front sets the width at each height; the top shapes the nose and tail.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-2 gap-3">
        {SLOTS.map(({ kind, title, label }) => (
          <div key={kind} className="flex min-w-0 flex-col gap-1.5">
            <span className="text-sm font-medium">{title}</span>
            <DropZone
              label={label}
              onFile={(f) => onFile(kind, f)}
              busy={busy[kind]}
              cutout={previews[kind]}
              compact
            />
            {previews[kind] && (
              <div className="flex flex-col">
                {kind === "top" && (
                  <Button
                    type="button"
                    variant={topFlip ? "secondary" : "ghost"}
                    size="sm"
                    aria-pressed={topFlip}
                    title="Use this if the nose and tail come out swapped"
                    disabled={busy.top}
                    onClick={onFlip}
                  >
                    <ArrowLeftRight /> Swap ends
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  disabled={busy[kind]}
                  onClick={() => onRemove(kind)}
                >
                  <X /> Remove
                </Button>
              </div>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
