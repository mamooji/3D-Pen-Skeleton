export type Paper = "a4" | "letter";

export interface Params {
  detail: number;
  ribs: number | null;
  rings: number | null;
  thickness: number;
  size_cm: number;
  paper: Paper;
  stack: boolean;
  features: boolean;
  /** 0 round (the balloon guess), 1..4 increasingly boxy (flat sides, for cars and boxes). */
  shape: number;
  /** Real width side to side, for boxy shapes; null picks one from the length. */
  width_cm: number | null;
  /** Side panels, for boxy shapes. */
  panels: boolean;
  /** The object faces the other way in the top photo than in the side photo. */
  top_flip: boolean;
}

export const DEFAULT_PARAMS: Params = {
  detail: 3,
  ribs: null,
  rings: null,
  thickness: 1,
  size_cm: 15,
  paper: "a4",
  stack: true,
  features: false,
  shape: 0,
  width_cm: null,
  panels: false,
  top_flip: false,
};

export interface Polyline3D {
  color: string;
  pts: [number, number, number][];
}

export interface TemplateResult {
  pages: string[];
  warnings: string[];
  info: {
    ribs: number;
    rings: number;
    pages: number;
    size_mm: [number, number];
    params: Params;
    /** The width used: from the photos, or for a boxy shape (the default when none was set); null when round. */
    width_cm: number | null;
    /** Whether a front or top photo set the width. */
    front: boolean;
    top: boolean;
  };
  model: Polyline3D[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

// Used when the response has no message of its own (e.g. it came from Caddy, not the app).
const FALLBACK: Record<number, string> = {
  413: "That photo is too large. Try one under 25 MB.",
  429: "Too many requests. Please wait a minute and try again.",
  502: "The app is restarting. Please try again in a few seconds.",
  503: "The app is busy or restarting. Please try again in a few seconds.",
  504: "The app is busy or restarting. Please try again in a few seconds.",
};

async function check(res: Response): Promise<Response> {
  if (res.ok) return res;
  let msg =
    FALLBACK[res.status] ??
    "Something went wrong on our side. Please try again.";
  try {
    const body = await res.json();
    if (typeof body.detail === "string") msg = body.detail;
  } catch {
    /* not JSON */
  }
  throw new ApiError(msg, res.status);
}

async function request(input: string, init: RequestInit): Promise<Response> {
  try {
    return await check(await fetch(input, init));
  } catch (e) {
    // fetch only throws TypeError when the request never got a response.
    if (e instanceof TypeError)
      throw new ApiError(
        "Can't reach the server. Check your connection and try again.",
        0,
      );
    throw e;
  }
}

/** mask: the cut-out made in the browser (see lib/cutout.ts). Without one, the server makes it. */
export async function segment(
  photo: Blob,
  mask: Blob | null = null,
): Promise<{ image_id: string; preview: string }> {
  const form = new FormData();
  form.append("file", photo, "photo");
  if (mask) form.append("mask", mask, "mask.png");
  return (await request("/api/segment", { method: "POST", body: form })).json();
}

/** The uploaded photos a template is built from: the side view, and optionally front and top views that set the width. */
export interface Photos {
  imageId: string;
  frontId: string | null;
  topId: string | null;
}

function post(
  path: string,
  photos: Photos,
  params: Params,
  signal?: AbortSignal,
) {
  return request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      image_id: photos.imageId,
      front_id: photos.frontId,
      top_id: photos.topId,
      params,
    }),
    signal,
  });
}

export async function template(
  photos: Photos,
  params: Params,
  signal?: AbortSignal,
): Promise<TemplateResult> {
  return (await post("/api/template", photos, params, signal)).json();
}

export async function exportPdf(photos: Photos, params: Params): Promise<Blob> {
  return (await post("/api/export", photos, params)).blob();
}
