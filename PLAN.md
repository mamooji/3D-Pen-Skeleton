# Launch Plan

Goal: launch the app publicly as fast as possible, cheaply, and able to handle many users at once. Accounts and paid tiers come after launch.

## Where we left off (2026-10-10)

Live at **https://trace3dpen.com** (Cloudflare in front, a Cloudflare Origin CA certificate on Caddy): landing page at `/`, tool at `/app/`, Ko-fi tips. Every push to `main` deploys automatically. The product is named **Trace 3D Pen** to match the domain. Phase 1 §1–5 are done; next up is building a few models to photograph, then launch posts.

**Uptime monitor:** UptimeRobot (free plan) runs a keyword check on `https://trace3dpen.com/api/health` for `"ok":true` every 5 minutes and emails on failure.

**Frontend formatting:** Prettier (defaults plus Tailwind class sorting) in `frontend/`. CI fails on unformatted code, so run `npm run format` before pushing, and after `shadcn add` (the CLI writes files without semicolons).

**Ko-fi:** Stripe approved the account, so card tips work. The page's website link points to https://trace3dpen.com. Never say "donate" or "donations" in public copy: Stripe only allows that for registered charities.

**§4 legal and analytics: done.** Privacy policy at `/privacy/`, terms at `/terms/`, Umami counting visits and the `upload`, `pdf-download`, and `kofi` events. Dashboard: `ssh -L 3000:localhost:3000 skeleton`, then http://localhost:3000. Keep the privacy policy in sync with what the code and Cloudflare actually do.

**Domain `trace3dpen.com`** (bought at Squarespace, DNS on Cloudflare's free plan) is live, with Cloudflare SSL/TLS on **Full (strict)**. Caddy trusts Cloudflare's IP ranges and passes the real visitor IP to the app and Umami, `www` redirects to the bare domain, and the server's IP no longer serves the site. `SITE_ADDRESS=trace3dpen.com www.trace3dpen.com` is in the server's `.env`.

**Origin certificate:** Caddy serves a Cloudflare Origin CA certificate for `trace3dpen.com` and `*.trace3dpen.com`, valid until **2041-10-05**. Only Cloudflare trusts it, so it works only with the proxy on and Full (strict). It's in `/opt/skeleton3d/certs/` (`origin.pem`, `origin.key`) on the server only, never in the repo. It replaced Let's Encrypt, whose renewals would have had to reach the server through Cloudflare, which gets risky once the firewall only allows Cloudflare. To replace it: Cloudflare → SSL/TLS → Origin Server → Create Certificate, copy both files over the old ones, then `docker compose restart caddy`. Keep in Cloudflare: Scrape Shield's **Email Address Obfuscation** off (it rewrites the contact email and breaks React hydration), and Web Analytics' automatic setup, Rocket Loader, and Bot Fight Mode off (they'd add scripts or cookies the privacy policy doesn't mention).

**Phase 2 (background removal in the browser):** live since 2026-10-09 and working on a Mac (Chrome), an iPhone (Safari) and Android Chrome; Cloudflare caches the model. **Downsizing check done 2026-12-08: keep the current server** (see the Phase 2 checklist for why).

**Better 3D shapes:** started 2026-10-09 to fix boxy objects like cars, which come out as cigars. Step 1 (Shape, Width, Side panels) is live and looks good. Steps 2 (front photo, with mirror removal) and 3 (top photo) are built, tested locally in Chrome with real photos of one car, and committed, **not pushed** (2026-12-08). **Pick up here:** push to deploy (the user hadn't said to yet), then try the three car photos on the live site and check Umami gets `view: front` / `view: top` uploads.

**Next up:**
1. **Build a few models** (in progress) and photograph them: these feed both the launch posts and the landing page gallery (add them to `GALLERY` in `frontend/src/landing/Landing.tsx`; photos go in `frontend/public/landing/gallery/`).
2. **Launch posts:** r/3Dpen, 3D-pen Facebook groups, and short TikToks/Shorts showing photo → template → build. Claude can draft the Reddit post and a video script. On hold until there are photos.

## Key numbers (measured on an M1 Pro, 1600×1200 photo)

| Step | Time | Memory |
|---|---|---|
| Background removal (rembg, `isnet-general-use`) | ~1.3 s | ~1.45 GB |
| Everything else in upload (inflate, crop, fields) | ~0.1 s | ~120 MB |
| Rebuild template (slider change) | ~0.03 s | — |
| PDF export | ~0 s | — |

- Only the upload is expensive; slider changes are nearly free.
- Background removal is ~95% of CPU and ~90% of RAM. Expect 2–4 s per upload on a VPS.

## Hosting

- **Hetzner Cloud, Regular Performance, 3 vCPU / 4 GB / 80 GB** (CA$37.49/mo; Cost-Optimized wasn't available), Ubuntu 24.04. 4 GB is why background removal runs one at a time (`SEGMENT_CONCURRENCY=1`) with a 4 GB swap file. Measured on the server: 2–3 s per upload, ~1.7 GB RAM in use.
- Log in as `deploy` (SSH keys only, passwordless sudo). The IP is in the `VPS_HOST` GitHub secret and the Mac's SSH config (kept out of the repo so Cloudflare can hide it). Authorized keys: the Windows PC, the Mac (`ssh skeleton` via `~/.ssh/config.d/skeleton.conf`), and the GitHub Actions deploy key. To add a machine without SSH, use the Hetzner web console (Rescue → Reset root password, then Console) and append the key with `>>`. **Hetzner Cloud Firewall** (the real gate): TCP 22 and ICMP from anywhere, TCP 80 and 443 **only from Cloudflare's IP ranges** (https://www.cloudflare.com/ips/), so the site can't be reached around Cloudflare. Keep ICMP: path MTU discovery needs it. If Cloudflare adds ranges, update both the firewall rules and `trusted_proxies` in `caddy/Caddyfile`. `ufw` also allows only 22/80/443, but Docker's published ports bypass it, so it doesn't actually filter 80/443.
- When resizing, choose **"CPU and RAM only"** so the disk doesn't grow and a downgrade stays possible.
- **Cloudflare** (free plan) in front: DDoS protection, static caching, hides the origin IP.
- After Phase 2 moves background removal to the browser, downsize to ~2 vCPU / 4 GB (~€4–5/mo).

Why Hetzner: the cheapest compute by far (DigitalOcean/Linode ~3–4×, Render/Railway/Fly ~$25–50+ for 2 GB+). The price is flat, so going viral makes it slower, not more expensive. Serverless is a poor fit: cold starts load a 1.5 GB model, and the in-memory cache doesn't survive across instances.

## Deploy architecture

```
push to main ─► GitHub Actions: tests + format check ─► build image ─► push to ghcr.io
                                                                  │
                                                                  ▼
                          SSH into VPS: docker compose pull && up -d
                                                   │
   Internet ─► Cloudflare ─► Caddy (HTTPS, :443) ─► app container (:8000)
```

- Multi-stage `Dockerfile`: Node builds `frontend/dist`, Python slim runs uvicorn with **one worker**. The rembg model is downloaded during the build and ships in the image.
- `docker-compose.yml`: `app` + `caddy` (Cloudflare Origin CA certificate mounted from `/opt/skeleton3d/certs/`, no default upload size limit) + `umami` and `umami-db` (analytics; Caddy exposes only `/stats/script.js` and `/stats/api/send`, and the dashboard is on the server's `127.0.0.1:3000`).
- GitHub Secrets: `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY` (a deploy-only key), `VPS_KNOWN_HOSTS` (the server's SSH host key).
- Images are tagged `latest` + commit SHA. Each deploy pins its SHA as `APP_IMAGE` in `/opt/skeleton3d/.env` and only rewrites that line, so keep other settings (e.g. `SITE_ADDRESS`) in the same file. Roll back by setting `APP_IMAGE` to an earlier SHA and running `docker compose up -d`.
- Processed uploads live in the `uploads` Docker volume and are deleted 6 h after last use.
- The deploy restarts the app, so there's ~20 s of downtime per deploy.

---

## Phase 0: Decisions (now)

- [x] Buy a domain: `trace3dpen.com` (Squarespace)
- [x] Pick the product name: **Trace 3D Pen**, to match the domain (the repo, server paths, and image name still say "skeleton")
- [x] Create the Hetzner account and a server (went with 3 vCPU / 4 GB; see Hosting)
- [x] Create a Cloudflare account and move the domain's DNS there

## Phase 1: Launch (~1–2 weeks)

### 1. Production-proof the tool (do first: this is what would break on launch day)
- [x] **Fix cache eviction.** Only 20 uploads are kept in memory (`backend/app/main.py:22`). With more than 20 concurrent users, people get "Image not found or expired" mid-session. Save prepared masks to disk (or Redis) keyed by hash.
- [x] **Limit concurrent background removals** (~2 at a time, with a queue). rembg already uses every core, so running more at once only slows everyone down and uses more RAM. Show a "Processing…" state in the UI.
- [x] **Downscale photos in the browser** before upload (e.g. 1600 px max side).
- [x] **Rate-limit uploads per IP** (Caddy or app).
- [x] Add a `/api/health` endpoint.
- [x] Split dev dependencies (`pytest`, `httpx`) out of `backend/requirements.txt`.
- [x] Friendly error states in the UI.

### 2. Landing page
- [x] Routing: `/` = landing, `/app` = tool
- [x] Hero with a before-and-after: photo → template → finished 3D-pen build (a generated duck for now; swap in a real build photo when there is one)
- [x] "How it works" in 3 steps
- [ ] Gallery of real examples (section is built and hidden until `GALLERY` in `frontend/src/landing/Landing.tsx` has photos)
- [x] FAQ
- [x] "Try it free" button
- [x] Pre-render the landing page to static HTML at build time (SEO + link previews)
- [x] Open Graph image, favicon, meta tags (set `SITE_URL` once there is a domain, for absolute preview URLs)

### 3. Tips (no backend code)
- [x] Ko-fi (ko-fi.com/mamooji): 0% on one-off tips with Contributor off, only card/PayPal processing fees
- [x] Small button in the header
- [x] Friendly prompt right after PDF export

### 4. Legal and analytics
- [x] Privacy policy at `/privacy/` (server in Ashburn, US; covers GDPR basics). The app no longer writes access logs, so the policy can say IP addresses aren't logged. Keep the policy in sync with what the code actually stores.
- [x] Terms of use at `/terms/`
- [x] Self-hosted Umami, no cookies, so no cookie banner is needed (dashboard via SSH tunnel, see "Where we left off")

### 5. Infrastructure
- [x] VPS setup: non-root `deploy` user, SSH keys only, `ufw` (22/80/443), Docker + compose plugin, swap file, `unattended-upgrades`
- [x] `Dockerfile` + `docker-compose.yml` + `caddy/Caddyfile`
- [x] GitHub Actions workflow: test → build → push to GHCR → deploy over SSH (`.github/workflows/deploy.yml`)
- [x] DNS A record → VPS, proxied through Cloudflare
- [x] Docker log rotation
- [x] Docker healthcheck using `/api/health`
- [x] Uptime monitor (UptimeRobot, keyword check on `/api/health`)

### Launch
- [ ] Post in r/3Dpen, 3D-pen Facebook groups, and short TikToks/Shorts showing photo → template → build

## Phase 2: Background removal in the browser

This removes ~90% of server load and lets the VPS shrink to ~€4–5/mo.

- [x] Run background removal on the user's device: onnxruntime-web 1.30 on **WebGPU** in a Web Worker (`frontend/src/lib/cutout.ts`, `cutout.worker.ts`), copying rembg's pre/post-processing exactly. ~250 ms per photo on an M1 Pro (server: 2–3 s).
- [x] **No WASM fallback** (decided 2026-10-09): on phones a 1024² ISNet on the CPU would take tens of seconds and ~1 GB, and fp16 runs poorly there. Browsers without WebGPU or `shader-f16`, with Data Saver on, or hitting any error or a 20 s timeout use the server instead.
- [x] Upload the photo **plus a separate grayscale mask** (the model's raw 1024×1024 output), not a transparent PNG: browsers blacken fully transparent pixels, which would spoil the preview's faded background. `/api/segment` takes an optional `mask`, stretches and thresholds it like rembg, skips the queue (still rate limited), and includes it in the cache key.
- [x] Keep server-side rembg as the fallback (unchanged)
- [x] Model: `isnet-general-use` (Apache-2.0) converted to **fp16 (90 MB)** with its 11 training-only outputs removed. Same masks as fp32 on 16 test photos. int8 (46 MB), silueta (44 MB), and u2netp (4.6 MB) were all clearly worse. Made by `backend/scripts/browser_model.py`, in its own Docker build stage, served at `/models/isnet-general-use-fp16-v1.onnx` (bump the version in the name and in `cutout.ts` if it changes). Browsers keep it in Cache Storage, saved only after it loads and runs.
- [x] Parity in Chrome (Apple GPU): 15/16 test photos give the same template as the server (sizes within 1 mm). The odd one out is a row of overlapping shoes, which neither path cuts out usefully.
- [x] The `upload` event in Umami now has `cutout` (`browser`/`server`) and `reason`. Privacy policy updated.
- [x] Deployed 2026-10-09 (`694130a`); a live upload sent a browser-made mask. **Cloudflare Cache Rule** "Model and wasm": `starts_with(http.request.uri.path, "/models/") or ends_with(http.request.uri.path, ".wasm")`, eligible for cache, Edge TTL from the `Cache-Control` header (Caddy sends `immutable` for `/assets/*` and `/models/*`). Cloudflare doesn't cache those extensions without it; check for `cf-cache-status: HIT`.
- [x] Phone test: an iPhone (Safari) cut out a photo in the browser on 2026-10-09 (the server's model never loaded). Android Chrome not tested yet.
- [x] **Downsizing check (around 2026-10-20, after a week or two of real traffic).** Two read-only signals, from the Mac:
  - **Did the server cut anything out itself?** rembg loads its model (~1.5 GB RAM) only the first time the server has to cut a photo out, then keeps it until the app restarts (every deploy). `ssh skeleton 'docker stats --no-stream $(cd /opt/skeleton3d && docker compose ps -q app)'`: ~150 MB means no server cut-outs since the last deploy, ~1.5 GB+ means at least one. Check `docker compose ps app` too, for how long it's been up.
  - **The browser/server split** from Umami's `upload` event (`cutout` = `browser`/`server`, `reason` = why not the browser). Visitors with Do Not Track or blockers aren't counted, so treat it as a sample. Query on the server (read-only): `docker compose exec -T umami-db psql -U umami -d umami -c "select d.string_value, count(*) from website_event e join event_data d on d.website_event_id = e.event_id where e.event_name = 'upload' and d.data_key = 'cutout' and e.created_at > now() - interval '14 days' group by 1"`, or `data_key = 'reason'` to see why uploads went to the server.
  - Downsize if nearly all uploads are `browser`. Server cut-outs then run one at a time (`SEGMENT_CONCURRENCY=1`) and may take longer on the smaller box; that's fine if they're rare. Hetzner console → server → Rescale → **CPU and RAM only** (keeps the disk, so it can be undone), ~2 vCPU / 4 GB. Rescaling powers the server off for a minute or two. Then check `/api/health` and the UptimeRobot email.
  - **Result (2026-12-08): don't downsize; keep the CPX21.** The app had been up 8 weeks at 1.9 GB (the server's rembg model loaded). Of the 72 uploads since 2026-10-09, **34 (47%) were cut out in the browser**; the server did the rest: `no-webgpu` 14 (older Safari, Firefox, Android tablets), `model-loading` 13 (uploaded before the 90 MB model finished downloading), `no-f16` 8 (Samsung phones, some Windows/Linux Chrome), timeout/error 3. Traffic is tiny (~15–70 page views and 3–16 uploads a week, load average ~0).
  - **Why there's nothing to downsize to:** the server is 3 vCPU / 4 GB / 80 GB in Ashburn (us-east), i.e. a CPX21. The "~2 vCPU / 4 GB for €4–5" target was EU pricing; the next step down in the US appears to be 2 GB (confirm in the Hetzner console), which can't hold the server fallback (~1.5 GB for rembg; the box already uses 2.7 of 3.7 GB plus ~700 MB swap). A CPU-and-RAM-only rescale also keeps the 80 GB disk, which rules out smaller-disk plans, so shrinking would mean moving to a new server. The fallback must stay while about half of uploads need it.
  - **Possible fix (low priority):** `model-loading` uploads wait for the server (2–3 s) instead of the browser (~1 s) because `cutOut()` in `frontend/src/lib/cutout.ts` only waits for the model when `readySoon()`. Waiting longer, or showing download progress, would move most of those 13 to the browser. It doesn't change the server size.
- [x] Android Chrome test: real visitors on Android Chrome have had photos cut out in the browser (seen in Umami, Nov 2026).

## Better 3D shapes (started 2026-10-09)

**The problem:** the outline (cut-out) is right, but the 3D shape is wrong for anything that isn't round. `inflate.py` makes one outline into a balloon: the half-thickness at each point is `sqrt(4u)` from solving `lap(u) = -1`, so it depends only on how far that point is from the outline, and the back mirrors the front. A car's side photo becomes a cigar: every rib is an ellipse about as wide as the car is tall there, narrowest at the roof and bumpers, while a real car's ribs are rounded rectangles of roughly constant width. Characters suffer similarly (an arm in front of the body merges with it into one fat blob).

**Route chosen (2026-10-09): #1 now, #2 if #1 isn't enough.**

### Step 1: "Boxy" shape controls (live since 2026-10-09, `553db46`)
- [x] **Prototype** (2026-10-09, a side photo of a Porsche 911): boxy thickness `h = W * tanh(k * h0 / W)`, where `h0` is today's balloon half-thickness and `W` the real half-width, gives car-like rounded-rectangle ribs and a rounded-rectangle top view. **k=3 to k=6 look right** (k=1.5 still looks like a balloon; k=6 is nearly a brick). Still 6 ribs, 2 rings, 1 page, no warnings.
- [x] **Shape slider** (Round · Slightly boxy · Boxy · Very boxy · Brick = k 3, 4, 5, 6) in the **main settings**, not under Advanced as first planned, because it swaps Thickness for Width there. **Round = today's output exactly, and it's the default.** Applied at template-build time to the cached body (`inflate.boxy`), so the upload cache didn't change.
- [x] **Width (cm)** takes Thickness's place while Shape isn't Round. It defaults to 40% of the object's length (shown as "6 cm (auto)" at 15 cm), and the thickness is ignored for boxy shapes.
- [x] **Side panels** (user request, prototyped 2026-10-09): extra copies of the outline on each side, cut from the body parallel to the photo at about 85% of the half-width. At k=6 a panel matches the outline almost exactly (95% of its area, wheel arches included); at k=3 it's a smoothed, smaller outline (78%). An Advanced switch, off by default, shown only when Shape isn't Round; one panel per side. Printed once, labelled "Side panel: make 2", with each rib's and ring's attachment line on it and matching lines on the ribs and rings; in the 3D preview.
- [x] API params (`shape`, `width_cm`, `panels`) and tests: Round reproduces today's templates exactly; boxy ribs have flat sides at the chosen width; the width defaults from the length and replaces the thickness; panels sit at ±85% and print. Checked in the real app with the 911 photo: print pages, 3D preview, PDF.
- [x] Deployed; the live API returns the boxy template with panels and its PDF.
- [x] Tried more boxy things on the live site (2026-10-10): looks good.
- Known limits: the cabin is as wide as the body, and the nose doesn't narrow in the top view. That's for step 2.

### Step 2: Side + front photos (built 2026-12-08, not deployed)
- [x] **Prototype** (2026-10-10, the 911 side photo and a *drawn* stand-in front outline at 991 Turbo proportions; no freely licensed straight-on front photo turned up on Commons or Openverse). At each height, the front outline's half-width (the larger of left and right from its centre line) becomes the thickness wherever the side outline is. The photos are lined up by the object's top and bottom, so either can be any size or zoom; the width came out exactly right (118 px, as the real proportions predict). On its own this gives square-cut ends in the top view, so it's combined with step 1's rounding: `h = min(front, W * tanh(k * h0 / W))`, with `W` the front's widest half-width. **k=6 (Brick) looks best:** the real front shape (wide body, cabin narrowing above the shoulder, narrower roof) with rounded nose, tail, roof and sills. At k=3 the rounding makes the lower body bulge.
- [x] **Validated (2026-12-08)** with real side, front and top photos of the same car (user-supplied studio photos in `~/Downloads/{sideView,frontView,topView}.jpeg` on the Mac; not freely licensed, so keep them out of the repo and the gallery). All three cut out cleanly in the browser. Measured against the real top photo's outline, the top view's mean error (as a share of the width) is Round 21.6%, Brick with the guessed width 8.6%, **front photo + Brick 7.4%**. The width came from the photo instead of a guess.
- [x] **Mirror removal (done 2026-12-08, `inflate.without_stalks`; the views are still lined up by the front photo's original top and bottom, since the side photo has the antenna too).** The side mirrors are part of the front outline, so where the body narrows into the cabin the ribs get jagged "wings". Fix, prototyped: before taking widths, open the front mask with a disk of radius **5% of the object's smaller side** and keep the largest connected piece. That removes both mirrors and the antenna and keeps the body and tyres (3% was too small to cut the mirror stalks). The ribs come out clean. Put it in `front_half_widths` (or the pipeline just before it) and add a test: a body with two small blobs on thin stalks gives the same widths as the body alone.
- [x] **Backend:** each photo is uploaded on its own as today (own `image_id`, cut out in the browser or on the server). `/api/template` and `/api/export` take an optional `front_id`. With it, the front photo sets the width, so `width_cm` is ignored; Shape sets the rounding (Round → k=2, then 3–6). Side panels still work. Tests: lining up and scaling by height; a front outline narrower at the top gives ribs narrower at the top; no `front_id` gives exactly today's templates. Done: `inflate.front_half_widths` and `inflate.fit_to_front`, `pipeline.FRONT_K`, `info.front`; a forgotten front photo is a 404 like the side photo.
- [x] **Frontend:** "Add a front view (optional)" under the photo, with its own cut-out preview and a remove button; Width is hidden while a front photo is in use, with a note that the width comes from the front photo. Re-upload both photos if the server has forgotten them. Upload event: `view: front`. Done, plus: the first front photo moves Shape from Round to **Brick** (it looked best in the prototype); a new side photo clears the front photo (it's most likely a new object); Side panels are available at any Shape with a front photo; the side upload event now carries `view: side`; privacy policy and "How it works" mention the front view.
- [x] Tested locally in Chrome with drawn side and front photos: width matched the drawing's proportions (8.1 cm at 15 cm), the cabin came out narrower in ribs and the 3D preview, side panels and Remove worked, and a forgotten photo (cache cleared) was re-sent and rebuilt without an error.
- Known limits: between the wheels the body is filled in (only the outermost width at each height is kept). The nose doesn't narrow from above without a top photo (step 3).

### Step 3: Top photo (built 2026-12-08, not deployed)
- **Prototype** (the same car): also limit the body at each point along the length by the top photo's half-width: `h = min(front(height), top(length), W * tanh(k * h0 / W))`, with mirrors removed from both photos as in step 2. The top photo is lined up with the side photo by the object's two ends. **The top view's error drops from 7.8% to 0.8%:** the rings follow the real car (tapered nose, wide rear wheel arches), and the ribs are unchanged in shape.
- **Open question: which way the photos face.** The prototype knew the car faced left in the side photo and down in the top photo. The app would need either a "flip" button on the top photo's preview, or to guess by comparing the top photo's width profile with the front photo's widths and the side photo's outline. Start with the button, and note it in the UI: "Line the front of the object up with the side photo".
- [x] **Built.** Backend: `inflate.top_half_widths` (the length runs along the top photo's longer side, so it can be upright or sideways; its top or left end goes to the side photo's left end), `inflate.fit_to_views` (replaces `fit_to_front`; the rounding's `W` is the narrower view's full width), `top_id` on `/api/template` and `/api/export`, `params.top_flip`, `info.top`. A top photo works on its own too. Tests: lining up at any zoom, upright or sideways; flip; a tapered nose gives narrower rings at the nose; the API and a forgotten top photo.
- [x] **Frontend:** front and top share one **"More views (optional)"** card, side by side (three stacked photo cards pushed Settings too far down), each with Add/Replace and Remove; the top slot has a **"Swap ends"** toggle (`top_flip`). The width note says which photos set it. `view: top` in the upload event; privacy policy and "How it works" updated.
- [x] **Checked with the real car** (Swap ends on, because the car points down in its top photo and left in its side photo): top-view error **0.8%**; with the ends the wrong way round it's 2.6%, so a wrong guess costs little (front only: 7.4%). The width came out at 6.8 cm for a 15 cm long car, ~9% wider than the real car's proportions (probably camera perspective). Re-uploading all three photos after the server forgot them worked.
- Possible later: guess the orientation instead of the Swap ends button.

### Held back (revisit if there's demand)
- **Magic wand / brush editor** (Segment Anything in the browser): fixes wrong cut-outs and picks out a single part. The car's cut-out is already right, so this doesn't help the current problem.
- **Depth from one photo** (e.g. Depth Anything V2 Small, Apache-2.0, in the browser): shapes the front surface and shows which parts are in front. The most promising next step for characters.
- **Part painting:** the user paints parts and sets each part's depth or thickness. A lot of UI work.
- **AI image-to-3D** (e.g. TripoSR, MIT): generates a full mesh, back included, which we'd then slice. The best quality, but it needs a GPU (~$0.01–0.05 per model on a hosted service), so it could be a Phase 4 supporter perk.

## Phase 3: Accounts (once there's real usage)

The tool stays fully usable without an account. Accounts unlock saving.

- [ ] Supabase: auth (Google + email magic link), Postgres, file storage
- [ ] The React app handles sign-in; FastAPI checks the Supabase JWT on protected endpoints
- [ ] "My templates": save the photo, settings, and PDF, and reopen them later
- [ ] "Sign in to save this template" prompt after export

## Phase 4: Earn more than donations (only if traffic justifies it)

- [ ] "Supporter" tier via Stripe Checkout + webhooks, tied to accounts. Perks could be unlimited saved templates, larger or more detailed templates, a badge, and early access. The core tool stays free.
- [ ] Community gallery: builds shared next to their templates (brings people back, adds search content, feeds the landing page)

## Scaling path (only when needed)

1. Upgrade the Hetzner box in place (minutes)
2. Multiple workers sharing the disk/Redis cache
3. A separate server just for background removal
