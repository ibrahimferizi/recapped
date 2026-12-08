import {guard, redis} from '../lib/shared.js';
import {createGenreLookup, BusyError, UpstreamError} from '../lib/genres.js';

const MAX_ARTIST_LENGTH = 200;
const RATE_LIMIT = 60;
const WINDOW_SECONDS = 60;

const lookupGenres = createGenreLookup({redis});

export default async function handler(req, res) {
    if (!(await guard(req, res, {
        session: 'active',
        ipLimit: {key: 'genres', limit: RATE_LIMIT, windowSeconds: WINDOW_SECONDS}
    }))) {
        return;
    }

    const {artist} = req.query;

    if (!artist || typeof artist !== 'string') {
        return res.status(400).json({error: 'Missing artist'});
    }

    if (artist.trim().length === 0) {
        return res.status(400).json({error: 'Artist is empty'});
    }

    if (artist.length > MAX_ARTIST_LENGTH) {
        return res.status(400).json({error: `Artist name too long (max ${MAX_ARTIST_LENGTH} chars)`});
    }

    try {
        const genres = await lookupGenres(artist);
        res.status(200).json({genres});
    } catch (err) {
        if (err instanceof BusyError) {
            res.setHeader('Retry-After', '5');
            return res.status(503).json({error: 'Genre lookups are busy'});
        }

        if (err instanceof UpstreamError) {
            console.error('genres upstream error:', err.message);
            return res.status(502).json({error: 'Genre lookup failed'});
        }

        console.error('genres error:', err);
        res.status(500).json({error: 'Internal error'});
    }
}
