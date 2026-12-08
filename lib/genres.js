export const MB_BASE = 'https://musicbrainz.org/ws/2';
export const USER_AGENT = 'Recapped/1.0 (https://github.com/ibrahimferizi/recapped)';

export const GAP_MS = 1100;
export const MAX_WAIT_MS = 20000;
export const REQUEST_TIMEOUT_MS = 8000;
export const HIT_TTL_SECONDS = 60 * 60 * 24 * 30;
export const MISS_TTL_SECONDS = 60 * 60 * 24 * 3;
export const MAX_TAGS = 5;
export const MIN_SCORE = 90;
export const MAX_ATTEMPTS = 3;
export const PENALTY_MS = 4000;
export const MAX_PENALTY_MS = 15000;
export const DEADLINE_MS = 45000;

const SLOT_KEY = 'mb:next-slot';
const CACHE_PREFIX = 'genres:mb:v1:';

export const SLOT_SCRIPT = `
local now = tonumber(ARGV[1])
local gap = tonumber(ARGV[2])
local maxWait = tonumber(ARGV[3])
local nextFree = tonumber(redis.call('GET', KEYS[1]) or '0')
local slot = math.max(nextFree, now)
if slot - now > maxWait then
    return -1
end
redis.call('SET', KEYS[1], tostring(slot + gap), 'PX', maxWait + gap + 1000)
return slot - now
`;

export const PENALTY_SCRIPT = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
local target = tonumber(ARGV[1])
if target > current then
    redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
end
return 1
`;

export class UpstreamError extends Error {
    constructor(message, status) {
        super(message);
        this.status = status;
    }
}

export class BusyError extends Error {
}

export function normalizeName(name) {
    return name.trim().toLowerCase();
}

export function cacheKey(name) {
    return CACHE_PREFIX + normalizeName(name);
}

function escapePhrase(value) {
    return value.replace(/[\\"]/g, '\\$&');
}

export function searchUrl(name) {
    const query = `artist:"${escapePhrase(name.trim())}"`;
    return `${MB_BASE}/artist?query=${encodeURIComponent(query)}&limit=5&fmt=json`;
}

export function lookupUrl(mbid) {
    return `${MB_BASE}/artist/${encodeURIComponent(mbid)}?inc=tags&fmt=json`;
}

export function pickArtist(results, name) {
    const wanted = normalizeName(name);
    const candidates = (Array.isArray(results) ? results : [])
        .filter(artist => artist && typeof artist.id === 'string' && Number(artist.score) >= MIN_SCORE);

    const exact = candidates.find(artist => typeof artist.name === 'string' && normalizeName(artist.name) === wanted);

    if (exact) {
        return exact;
    }

    return candidates.find(artist => Number(artist.score) === 100) || null;
}

export function extractTags(tags) {
    if (!Array.isArray(tags)) {
        return [];
    }

    return tags
        .filter(tag => tag && typeof tag.name === 'string' && Number(tag.count) > 0)
        .sort((a, b) => Number(b.count) - Number(a.count))
        .slice(0, MAX_TAGS)
        .map(tag => tag.name.toLowerCase().trim())
        .filter(Boolean);
}

export function createGenreLookup({
                                      redis,
                                      fetchImpl = fetch,
                                      sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
                                      now = Date.now
                                  }) {
    async function waitForSlot() {
        const wait = Number(await redis.eval(SLOT_SCRIPT, [SLOT_KEY], [now(), GAP_MS, MAX_WAIT_MS]));

        if (wait < 0) {
            throw new BusyError('Genre lookups are busy');
        }

        if (wait > 0) {
            await sleep(wait);
        }
    }

    async function penalize(ms) {
        await redis.eval(PENALTY_SCRIPT, [SLOT_KEY], [now() + ms, ms + 1000]);
    }

    async function readText(response) {
        try {
            return (await response.text()).slice(0, 200);
        } catch {
            return '';
        }
    }

    function retryAfterMs(response) {
        const seconds = Number(response.headers?.get?.('retry-after'));

        return Number.isFinite(seconds) && seconds > 0
            ? Math.min(seconds * 1000, MAX_PENALTY_MS)
            : PENALTY_MS;
    }

    async function attempt(url) {
        await waitForSlot();

        let response;

        try {
            response = await fetchImpl(url, {
                headers: {'User-Agent': USER_AGENT, 'Accept': 'application/json'},
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
            });
        } catch (error) {
            throw new UpstreamError(`MusicBrainz request failed: ${error.name}: ${error.message}`, 0);
        }

        if (!response.ok) {
            const body = await readText(response);

            if (response.status === 429 || response.status === 503) {
                await penalize(retryAfterMs(response));
            }

            throw new UpstreamError(`MusicBrainz responded ${response.status} ${body}`.trim(), response.status);
        }

        try {
            return await response.json();
        } catch {
            throw new UpstreamError('MusicBrainz returned invalid JSON', response.status);
        }
    }

    function retryable(error) {
        return error instanceof UpstreamError && (error.status === 0 || error.status === 429 || error.status >= 500);
    }

    async function getJson(url) {
        const started = now();

        for (let tries = 1; ; tries++) {
            try {
                return await attempt(url);
            } catch (error) {
                if (!retryable(error) || tries >= MAX_ATTEMPTS || now() - started > DEADLINE_MS) {
                    throw error;
                }

                console.warn(`genres retry ${tries}: ${error.message}`);
            }
        }
    }

    async function fetchGenres(name) {
        const search = await getJson(searchUrl(name));
        const artist = pickArtist(search?.artists, name);

        if (!artist) {
            return [];
        }

        if (Array.isArray(artist.tags)) {
            return extractTags(artist.tags);
        }

        const detail = await getJson(lookupUrl(artist.id));

        return extractTags(detail?.tags);
    }

    return async function lookupGenres(name) {
        const key = cacheKey(name);
        const cached = await redis.get(key);

        if (Array.isArray(cached)) {
            return cached;
        }

        const genres = await fetchGenres(name);

        await redis.set(key, genres, {ex: genres.length ? HIT_TTL_SECONDS : MISS_TTL_SECONDS});

        return genres;
    };
}