import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Box,
  Download,
  FileText,
  Loader2,
  PenTool,
  TriangleAlert,
} from "lucide-react";
import {
  ApiError,
  DEFAULT_PARAMS,
  exportPdf,
  segment,
  template,
  type Params,
  type Photos,
  type TemplateResult,
} from "./api";
import { cutOut, startCutoutModel } from "./lib/cutout";
import { shrinkPhoto } from "./lib/image";
import Uploader from "./components/Uploader";
import MoreViews, { type ViewKind } from "./components/MoreViews";
import Controls from "./components/Controls";
import TemplatePreview from "./components/TemplatePreview";
import { ModeToggle } from "@/components/mode-toggle";
import {
  SupportButton,
  SupportPrompt,
  supportPromptWanted,
} from "@/components/support";
import { track } from "@/lib/analytics";
import { SITE } from "@/site";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

// three.js is large; only load it when the 3D tab is opened.
const Viewer3D = lazy(() => import("./components/Viewer3D"));

/** A photo as sent to the server, kept so it can be sent again if the server has forgotten it. */
interface Sent {
  photo: Blob;
  mask: Blob | null;
}

/** Cut the object out (in the browser if possible) and upload the photo. */
async function uploadPhoto(
  file: File,
  view: "side" | ViewKind,
  onWait?: () => void,
) {
  const photo = await shrinkPhoto(file);
  const cut = await cutOut(photo, onWait);
  const r = await segment(photo, cut.mask);
  track("upload", { cutout: cut.where, reason: cut.reason, view });
  return {
    id: r.image_id,
    preview: r.preview,
    sent: { photo, mask: cut.mask },
  };
}

interface View {
  id: string;
  preview: string;
}

const NO_VIEWS = { front: null, top: null };

function isImage(file: File) {
  // Some systems give photos (e.g. HEIC) no type at all; let the server decide those.
  return !file.type || file.type.startsWith("image/");
}

export default function App() {
  const [imageId, setImageId] = useState<string | null>(null);
  const [cutout, setCutout] = useState<string | null>(null);
  // Optional front and top views of the same object, which set its width.
  const [views, setViews] = useState<Record<ViewKind, View | null>>(NO_VIEWS);
  const [viewBusy, setViewBusy] = useState({ front: false, top: false });
  const [params, setParams] = useState<Params>(DEFAULT_PARAMS);
  const [result, setResult] = useState<TemplateResult | null>(null);
  const [segmenting, setSegmenting] = useState(false);
  // The photo is waiting for background removal to finish loading in the browser.
  const [gettingReady, setGettingReady] = useState(false);
  const [building, setBuilding] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [thanks, setThanks] = useState(false);
  // The uploaded photos and their cut-outs, so they can be sent again if the server has forgotten them.
  const uploaded = useRef<Sent | null>(null);
  const uploadedViews = useRef<Record<ViewKind, Sent | null>>({ ...NO_VIEWS });
  const frontId = views.front?.id ?? null;
  const topId = views.top?.id ?? null;

  // Get background removal ready in the browser while the user picks a photo.
  useEffect(startCutoutModel, []);

  async function onFile(file: File) {
    if (!isImage(file)) {
      setError("That file isn't an image. Try a JPG or PNG photo.");
      return;
    }
    setError(null);
    setSegmenting(true);
    try {
      const r = await uploadPhoto(file, "side", () => setGettingReady(true));
      uploaded.current = r.sent;
      // A new side photo is most likely a new object, so its old front and top views no longer fit.
      uploadedViews.current = { ...NO_VIEWS };
      setViews(NO_VIEWS);
      setImageId(r.id);
      setCutout(r.preview);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSegmenting(false);
      setGettingReady(false);
    }
  }

  async function onViewFile(kind: ViewKind, file: File) {
    if (!isImage(file)) {
      setError("That file isn't an image. Try a JPG or PNG photo.");
      return;
    }
    setError(null);
    setViewBusy((b) => ({ ...b, [kind]: true }));
    try {
      const r = await uploadPhoto(file, kind);
      uploadedViews.current[kind] = r.sent;
      setViews((v) => ({ ...v, [kind]: { id: r.id, preview: r.preview } }));
      // Brick's flat sides and rounded corners look best with these photos; Round makes the lower body bulge.
      if (!views.front && !views.top)
        setParams((p) => (p.shape === 0 ? { ...p, shape: 4 } : p));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setViewBusy((b) => ({ ...b, [kind]: false }));
    }
  }

  function removeView(kind: ViewKind) {
    uploadedViews.current[kind] = null;
    setViews((v) => ({ ...v, [kind]: null }));
  }

  /** Run `fn` with the current photos, uploading them again once if the server says one has expired. */
  async function withPhotos<T>(
    photos: Photos,
    fn: (photos: Photos) => Promise<T>,
  ): Promise<T> {
    try {
      return await fn(photos);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404 && uploaded.current))
        throw e;
      // Ids come from the photos' contents, so sending them again gives the same ids.
      const resend = (sent: Sent | null) =>
        sent ? segment(sent.photo, sent.mask).then((r) => r.image_id) : null;
      const { front, top } = uploadedViews.current;
      const [imageId, frontId, topId] = await Promise.all([
        resend(uploaded.current),
        photos.frontId ? resend(front) : null,
        photos.topId ? resend(top) : null,
      ]);
      return fn({ imageId: imageId!, frontId, topId });
    }
  }

  // Rebuild the template shortly after the user stops moving a slider.
  useEffect(() => {
    if (!imageId) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setBuilding(true);
      try {
        setResult(
          await withPhotos({ imageId, frontId, topId }, (p) =>
            template(p, params, ctrl.signal),
          ),
        );
        setError(null);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError((e as Error).message);
      } finally {
        if (!ctrl.signal.aborted) setBuilding(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [imageId, frontId, topId, params]);

  async function onDownload() {
    if (!imageId) return;
    setDownloading(true);
    try {
      const blob = await withPhotos({ imageId, frontId, topId }, (p) =>
        exportPdf(p, params),
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "trace3dpen-template.pdf";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      track("pdf-download");
      if (supportPromptWanted()) setThanks(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="min-h-svh bg-muted/40">
      <header className="sticky top-0 z-10 border-b bg-background/80 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3 sm:px-6">
          <a
            href="/"
            aria-label="Home"
            className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground"
          >
            <PenTool className="size-5" />
          </a>
          <div className="min-w-0 flex-1">
            <h1 className="font-heading text-base leading-tight font-semibold">
              {SITE.name}
            </h1>
            <p className="truncate text-sm text-muted-foreground">
              Turn a photo into traceable pieces for a 3D-pen frame.
            </p>
          </div>
          <SupportButton />
          <ModeToggle />
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl items-start gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[340px_1fr]">
        <aside className="flex flex-col gap-4 lg:sticky lg:top-24">
          <Uploader onFile={onFile} busy={segmenting} cutout={cutout} />
          {imageId && (
            <>
              <MoreViews
                previews={{
                  front: views.front?.preview ?? null,
                  top: views.top?.preview ?? null,
                }}
                busy={viewBusy}
                onFile={onViewFile}
                onRemove={removeView}
                topFlip={params.top_flip}
                onFlip={() =>
                  setParams({ ...params, top_flip: !params.top_flip })
                }
              />
              <Controls
                params={params}
                resolved={result?.info.params}
                widthCm={result?.info.width_cm}
                widthFrom={
                  views.front && views.top
                    ? "the photos"
                    : views.front
                      ? "the front photo"
                      : views.top
                        ? "the top photo"
                        : null
                }
                onChange={setParams}
              />
              <Button
                size="lg"
                className="h-11 w-full text-base"
                onClick={onDownload}
                disabled={downloading || !result}
              >
                {downloading ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <Download />
                )}
                {downloading ? "Preparing PDF…" : "Download PDF"}
              </Button>
              {result && (
                <div className="flex flex-wrap justify-center gap-1.5">
                  <Badge variant="secondary">{result.info.ribs} ribs</Badge>
                  <Badge variant="secondary">{result.info.rings} rings</Badge>
                  <Badge variant="secondary">
                    {result.info.pages} page{result.info.pages === 1 ? "" : "s"}
                  </Badge>
                  <Badge variant="outline">
                    {(result.info.size_mm[0] / 10).toFixed(1)} ×{" "}
                    {(result.info.size_mm[1] / 10).toFixed(1)} cm
                  </Badge>
                </div>
              )}
            </>
          )}
        </aside>

        <main className="flex min-w-0 flex-col gap-4">
          {thanks && <SupportPrompt onClose={() => setThanks(false)} />}
          {error && (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertTitle>Something went wrong</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {result?.warnings.map((w) => (
            <Alert
              key={w}
              className="border-amber-500/40 text-amber-700 dark:text-amber-400"
            >
              <TriangleAlert />
              <AlertTitle>Heads up</AlertTitle>
              <AlertDescription className="text-amber-700/90 dark:text-amber-400/90">
                {w}
              </AlertDescription>
            </Alert>
          ))}

          {!imageId && !segmenting && <HowItWorks />}
          {segmenting && <Processing gettingReady={gettingReady} />}

          {result && (
            <Tabs defaultValue="pages" className="gap-4">
              <div className="flex items-center gap-3">
                <TabsList>
                  <TabsTrigger value="pages">
                    <FileText /> Print pages
                  </TabsTrigger>
                  <TabsTrigger value="3d">
                    <Box /> 3D preview
                  </TabsTrigger>
                </TabsList>
                {building && (
                  <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" /> Updating…
                  </span>
                )}
              </div>
              <TabsContent value="pages">
                <TemplatePreview pages={result.pages} />
              </TabsContent>
              <TabsContent value="3d">
                <Suspense
                  fallback={
                    <Skeleton className="h-[min(70vh,640px)] w-full rounded-xl" />
                  }
                >
                  <Viewer3D model={result.model} />
                </Suspense>
              </TabsContent>
            </Tabs>
          )}
        </main>
      </div>
    </div>
  );
}

const STEPS = [
  <>
    Upload a <strong className="text-foreground">side-view</strong> photo of one
    object, ideally on a plain background. For boxy things like cars, you can
    add straight-on <strong className="text-foreground">front</strong> and{" "}
    <strong className="text-foreground">top</strong> views too.
  </>,
  <>
    The app cuts out the object and uses its outline as the{" "}
    <strong className="text-foreground">profile</strong>.
  </>,
  <>
    It rounds the outline into a 3D shape and slices it into numbered{" "}
    <strong className="text-foreground">ribs</strong> (front view) and lettered{" "}
    <strong className="text-foreground">rings</strong> (top view).
  </>,
  <>
    Print the PDF at 100%, trace every piece with your 3D pen, then stand the
    ribs up on the profile at their numbered lines. Small ticks show where
    pieces meet.
  </>,
];

function HowItWorks() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">How it works</CardTitle>
        <CardDescription>Upload a photo to get started.</CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col gap-4">
          {STEPS.map((step, i) => (
            <li key={i} className="flex gap-3 text-sm text-muted-foreground">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                {i + 1}
              </span>
              <span className="pt-0.5 leading-relaxed">{step}</span>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

function Processing({ gettingReady }: { gettingReady: boolean }) {
  // A normal upload takes a few seconds; longer than that means it's waiting behind other people's.
  // The clock starts once the photo is no longer waiting for background removal to load in the browser.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (gettingReady) return;
    const timer = setTimeout(() => setSlow(true), 6000);
    return () => clearTimeout(timer);
  }, [gettingReady]);

  return (
    <div className="flex flex-col gap-4">
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {gettingReady
          ? "Getting ready to find the object (first time only)…"
          : slow
            ? "Lots of people are using this right now. You're in line, and it'll start in a moment…"
            : "Finding the object… this usually takes a few seconds."}
      </p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-5">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="aspect-[210/297] w-full rounded-sm" />
        ))}
      </div>
    </div>
  );
}
