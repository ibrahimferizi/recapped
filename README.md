# Recapped

> Recapped is an independent project and is not affiliated with, endorsed by, or sponsored by Spotify.

Create personalized music recap posters from your Spotify listening history, whenever you want.

![Recapped preview](./public/images/preview.png)

**Live:** [recapped-music.vercel.app](https://recapped-music.vercel.app)

## What it does

Recapped connects to your Spotify account, fetches your listening data, extracts album artwork colors, generates
AI-powered backgrounds, and composites everything into downloadable poster-style recap cards.

Choose between three generated variants, then download your favorite as a JPEG or share it straight from your device on
browsers that support sharing files.

## How it works

1. **Connect with Spotify** — secure OAuth login using PKCE and a state check
2. **Pick a range** — All Time or This Year
3. **Fetch listening data** — top artists, top tracks, and a calculated top genre
4. **Extract colors** — dominant colors are pulled from your album artwork
5. **Generate backgrounds** — three AI-generated designs with distinct shapes are created from those colors
6. **Composite the final card** — choose your favorite, then download or share it

If background generation fails (for example when the image service is unavailable or out of credit), Recapped falls back
to pre-generated backgrounds picked by the nearest color family, so recaps keep working.

## Access queue

Spotify only lets an app in Development Mode serve a handful of manually allowed accounts. Instead of adding people by
hand, Recapped runs a small automated waiting list.

```mermaid
flowchart LR
    A["Visitor enters name and email"] --> B["6-digit code by email"]
    B --> C["Joins the waiting list"]
    C --> D["Nightly batch"]
    D --> E["Allowed-user list updated"]
    E --> F["Email: your day is open"]
```

- **Email-verified, accountless.** People prove they own the address with a one-time code. There are no passwords or
  profiles; the browser keeps a status token so the page can show a place in the queue and the expected date.
- **Fair slots.** Four rotating slots plus one permanent slot. Everyone gets at least one full day (Skopje time).
  Someone is only removed when their slot is needed by a person who is waiting, and the longest-staying person goes
  first.
- **Hands-off operation.** A scheduled job plans each batch, updates the allowed-user list, emails the people who got
  in, deletes old records, and alerts the maintainer by email if anything fails. Running it twice in a day is safe, and
  the latest run is recorded so the schedule can be checked at a glance.
- **Honest limits.** The page tells people the email must match their Spotify account, shows the real queue position and
  date, and says plainly when they already have access.

## Architecture

| Piece                     | Role                                                                                                                                                                                   |
|---------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| **Frontend** (`src/`)     | Vanilla JS modules for login, recap generation, canvas rendering, the showcase and the access panel                                                                                    |
| **API routes** (`api/`)   | Serverless functions: token exchange, Spotify proxy, genres (MusicBrainz, cached in Redis, throttled to 1 request/second), image generation, usage counts, access queue, nightly batch |
| **Shared logic** (`lib/`) | Request guard (origin checks and rate limits), prompt builder, queue planner, access store, codes, mailer, time helpers                                                                |
| **Upstash Redis**         | Sessions, rate limits, counters, queue and access records                                                                                                                              |
| **Vercel Cron**           | Triggers the nightly batch                                                                                                                                                             |
| **Gmail API**             | Sends verification codes and access emails                                                                                                                                             |

Design choices worth noting:

- **Pure, tested core.** The queue rules (who comes off, who goes on, wait estimates, day boundaries including daylight
  saving) are pure functions with unit tests, separate from storage and network code.
- **Injected dependencies.** Routes and services are built from factories that receive their Redis client, mailer and
  clock, so everything is tested against fakes without touching a real service.
- **One writer for slots.** Requests only join the queue; only the nightly batch changes who has access, which removes a
  whole class of race conditions.
- **Self-healing.** The batch re-reads the real allowed-user list on every run and reconciles differences instead of
  trusting its own records.

## Security

- OAuth + PKCE authentication with a verified state parameter
- Third-party API keys and Spotify tokens never reach the browser; the browser only holds an HttpOnly session cookie
- Requests are proxied through serverless functions
- API routes validate input, check exact request origins, and are rate-limited
- Image prompts are built on the server from validated inputs, and image generation requires a live session
- Security headers and an enforced Content-Security-Policy
- Email codes are single-use, expire after 10 minutes, allow five attempts, and are stored only as keyed hashes; status
  tokens are stored only as hashes
- Header injection is rejected before any email is built, and address checks run before anything is sent
- Credentials used to maintain the allowed-user list are encrypted at rest and rotated on every use
- The nightly job requires a secret, refuses to run without protected accounts configured, and never removes users it
  does not manage

## Tech stack

- **Frontend:** Vite, Vanilla JS, HTML Canvas
- **Backend:** Vercel Serverless Functions and Vercel Cron
- **Data:** Spotify Web API, MusicBrainz (genre tags, CC BY-NC-SA 3.0)
- **Image generation:** Pollinations.ai (FLUX.2 Klein 4B, released under Apache 2.0)
- **Storage:** Upstash Redis
- **Email:** Gmail API
- **Hosting and analytics:** Vercel

## Privacy

See the [privacy policy](https://recapped-music.vercel.app/privacy.html). Recapped does not store your listening data;
it keeps a login session for up to 30 days and anonymous usage counts. If you join the access queue, your email and name
are kept until about 30 days after your access ends.