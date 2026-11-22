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

## Tech stack

- **Frontend:** Vite, Vanilla JS, HTML Canvas
- **Backend:** Vercel Serverless Functions
- **Data:** Spotify Web API, Last.fm API
- **Image generation:** Pollinations.ai (FLUX.2 Klein 4B, released under Apache 2.0)
- **Session storage:** Upstash Redis
- **Hosting and analytics:** Vercel

## Security

- OAuth + PKCE authentication with a verified state parameter
- Third-party API keys and Spotify tokens never reach the browser; the browser only holds an HttpOnly session cookie
- Requests are proxied through serverless functions
- API routes validate input, check exact request origins, and are rate-limited
- Image prompts are built on the server from validated inputs, and image generation requires a live session
- Security headers and an enforced Content-Security-Policy

## Running locally

Requirements: Node.js, the [Vercel CLI](https://vercel.com/docs/cli), and a Spotify developer app.

Create `.env.local` in the project root with:

```
VITE_CLIENT_ID=
VITE_REDIRECT_URI=
UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=
LASTFM_KEY=
POLLINATIONS_KEY=
```

`POLLINATIONS_KEY` must be a secret key (`sk_...`). Then run:

```
npm install
vercel dev
```

Spotify apps in Development Mode only allow accounts added to the app's allowlist, so other accounts will see an access
message after login.

To regenerate the fallback backgrounds (this spends image-service credit):

```
node scripts/generate-fallbacks.mjs
```

## Privacy

See the [privacy policy](https://recapped-music.vercel.app/privacy.html). Recapped does not store your listening data;
it keeps a login session for up to 30 days and anonymous usage counts.