# Reel Studio: 50 reels from one product link

Paste a product page (Shopify, WooCommerce or any shop). Reel Studio reads the product (name, price,
old price, sizes, photos, selling points), the shop (what it sells, who it sells to), writes 50
different reel scripts (10 selling angles × 5 hooks, 8 looks) and makes the videos: the product's
photos with camera moves, or AI clips from Meta's Muse video model (MetaMuse) when it is connected,
with styled words, transitions and original music. Captions and hashtags come with each reel.

Three parts, one server:

- **Home page** (`/`, `site/`): who we are, how it works, features, pricing, about, FAQ. Its round box
  takes a product link: the visitor watches the steps (checking the link, reading the product, finding
  who buys it, writing scripts, making videos) and gets a few reels (Settings: 6), **blurred** and
  marked PREVIEW. "Unlock with Pro" opens an account and keeps those reels.
- **Client dashboard** (`/app`, `studio/`): open an account, paste links, see every product's reels.
  Without Pro the reels are blurred and cannot be downloaded. With **Pro ($25 a month, 100 reels)**:
  sharp videos, 50 from one link, download one or all as a zip, captions and hashtags, edit the words
  and make a reel again. A free try becomes the full 50 with "Make all 50" (the reels made stay).
- **Super Admin** (`/admin`, the first account made there): overview (clients, paying, income, reels,
  new clients per day), clients (add, switch Pro on by hand for a bKash or bank payment, switch off,
  new password, delete, their videos and payments), every video (free tries too), payments, plans,
  settings (MetaMuse, Claude and Stripe keys; free tries, sign-up; brand) and the video editor.

Payment: Stripe Checkout when its keys are saved (webhook `/api/r/billing/webhook`, events
checkout.session.completed and invoice.paid); until then the admin switches Pro on by hand.

APIs to connect (Super Admin → Settings): MetaMuse (AI video clips; optional, photos are used without
it), Anthropic Claude (better scripts; optional, a built-in writer is used without it), Stripe (card
payments; optional, manual activation without it).

Code: `reels/` (scrape, writer, compose, muse, pipeline, db, api, billing), `site/` (home page), `studio/` (dashboard and Super Admin). Data in
`$VE_DATA` (default `data/`): `app.db` and the reels. `VE_REEL_WORKERS` sets how many reels render
at once.

MetaMuse: its API details could not be checked when this was built, so the address, model and
request are settings (Super Admin → Settings → Test connection makes one clip to prove it works).

# Cutline: AI video editing in a style you choose (the side tool, at /editor)

Upload raw footage, pick a style (built in, saved, copied from a reference video, or approximated
from a YouTube link) and download a finished edit in 9:16, 1:1, 4:5 or 16:9. Then ask for changes
in plain words ("faster", "bigger captions", "remove this part") and get a new version.

Everything runs on your own machine. No cloud service is needed; Claude is optional (below).

## Run it

```bash
./setup.sh      # once: Python packages, speech and face models (about 1.6 GB), fonts
```

```bash
./run.sh        # then open http://127.0.0.1:8765 (Reel Studio; the editor is at /editor)
```

Needs Python 3.11+, ffmpeg with libass, and tesseract with English and Bangla
(`apt install ffmpeg tesseract-ocr tesseract-ocr-ben`).

Optional, for changes the built-in rules do not understand (any wording, any language):

```bash
ant auth login   # or set ANTHROPIC_API_KEY
```

## On Render

The `Dockerfile` bakes in ffmpeg, tesseract, the models and the fonts. Create a Web Service with
runtime Docker and root directory `video-editor`. The first visit creates the Super Admin; the
editor at /editor is for the Super Admin only.

- English only (the default image, about 1 GB): needs 2 GB of memory (the Standard plan). Measured
  at 2 GB and 1 CPU: 1.4 GB at peak, a one-minute edit in about 6.5 minutes.
- English and Bangla: set the environment variable `WHISPER=turbo` before the build. Needs 4 GB
  (the Pro plan, 2 CPUs: 2.5 GB at peak, a one-minute edit in about 3.5 minutes).

Projects live in `/data`; without a persistent disk mounted there they are lost when the service
restarts or redeploys. `VE_CPUS` overrides the CPU count the app detects.

## How it works

```
upload ─► transcribe (words + timings) ─► plan the edit ─► render (ffmpeg) ─► download
             │                               ▲
             │                    style (numbers only)
             │                    ▲        ▲        ▲
             │             library   reference   YouTube link
             │                       file        (no download)
             ▼
   plain-word changes ─► style patch / removed words ─► re-plan, re-render (new version)
```

| Part | File | What it does |
|---|---|---|
| Transcription | `editor/transcribe.py` | Silero VAD splits speech. English: NVIDIA Parakeet TDT 0.6B (word timings from its tokens). Bangla: Whisper large-v3-turbo, words timed inside each speech segment by syllables. The language is detected by a small Whisper (base); South Asian guesses count as Bangla. |
| Style | `editor/styles.py` | One JSON describes an edit: pacing, zooms, transitions, captions, colour, music, energy. 8 built-in styles; saved styles go to `data/styles/`. |
| Reference analysis | `editor/analyze.py` | Measures a reference: cuts and shot length, punch-ins, cutaways, black-and-white shots, colour and contrast, vignette, captions (OCR: words at a time, position, size, case, colour, highlight, emphasis words), music tempo, cuts on the beat, flashes, energy. Only these numbers are kept; the file is deleted right after. |
| YouTube | `editor/youtube.py` | Never downloads. Title, channel and thumbnail from YouTube's oEmbed (and the Data API if `YOUTUBE_API_KEY` is set); the video plays in YouTube's own embedded player, where you tap at each cut (cut rhythm) and answer a few questions (captions, look, zooms, music). The closest built-in style is then tuned to that. |
| Edit plan | `editor/plan.py` | Removes fillers and long pauses, splits shots near the style's shot length at word gaps, snaps cuts to the music's beat, marks emphasis words, places zooms, cutaways and transitions. |
| Render | `editor/render.py`, `captions.py`, `music.py` | Face-aware framing for every aspect ratio, zooms, colour grade, transitions, karaoke captions (libass, Bangla shaped with HarfBuzz and Hind Siliguri), original music made in code and ducked under the voice, loudness to -15 LUFS. |
| Changes | `editor/commands.py`, `llm.py` | Rules understand common requests in English and Bangla (pacing, captions, zoom, transitions, colour, music, format, removing parts by time, phrase or playhead). Anything else goes to Claude when it is set up. |
| App | `server.py`, `web/` | FastAPI and a plain HTML/JS page. |

## Only the style is copied

A reference video is analysed into numbers (how long shots last, where captions sit, how warm the
picture is, the music's tempo) and deleted. Its footage, audio and words are never stored or used.
The music in your edit is generated for it, not taken from anywhere.

YouTube links are never downloaded or analysed frame by frame: the app uses only what YouTube
allows (the embedded player, oEmbed metadata, the Data API), and what you tell it while watching.
So a YouTube style is an approximation; for an exact copy of a style, upload a video file you have
the right to use.

## Captions in Bangla

Bangla captions use Whisper large-v3-turbo, which was far better than Whisper medium in tests
(and faster). Set `WHISPER=large-v3 ./setup.sh` for the most accurate, slower model. Every word can be
corrected on the transcript (double-click) before or after the edit. Captions are never uppercased
in Bangla and use a Bangla font, so conjuncts and vowel signs render correctly.

## Settings

| Variable | Default | |
|---|---|---|
| `VE_DATA` | `./data` | projects, renders, saved styles |
| `VE_MODELS` | `./models` | speech and face models |
| `VE_WORKERS` | 1 | renders at the same time |
| `VE_MAX_UPLOAD_MB` | 4000 | |
| `YOUTUBE_API_KEY` | none | more details for YouTube links |
| `VE_CLAUDE_MODEL` | claude-opus-5-5 | |
| `HOST`, `PORT` | 127.0.0.1, 8765 | |
