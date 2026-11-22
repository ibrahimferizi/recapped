import {guard} from '../lib/shared.js';
import {buildPrompt, buildImageUrl, VARIANT_COUNT} from '../lib/prompt.js';

const RATE_LIMIT = 10;
const WINDOW_SECONDS = 60;
const HEX = /^[0-9a-f]{6}$/i;
const MAX_GENRE_LENGTH = 50;

export default async function handler(req, res) {
    // return res.status(503).json({ error: 'forced failure' }); // test fallback backgrounds

    if (!(await guard(req, res, {
        ipLimit: {key: 'image', limit: RATE_LIMIT, windowSeconds: WINDOW_SECONDS},
        session: 'active'
    }))) {
        return;
    }

    const {colors, genre, variant} = req.query;

    if (typeof colors !== 'string' || typeof genre !== 'string' || typeof variant !== 'string') {
        return res.status(400).json({error: 'Invalid request'});
    }

    const colorList = colors.split(',').map(c => c.trim().toLowerCase());

    if (colorList.length < 1 || colorList.length > 5 || !colorList.every(c => HEX.test(c))) {
        return res.status(400).json({error: 'Invalid colors'});
    }

    if (genre.length > MAX_GENRE_LENGTH) {
        return res.status(400).json({error: 'Invalid genre'});
    }

    if (!/^\d$/.test(variant) || Number(variant) >= VARIANT_COUNT) {
        return res.status(400).json({error: 'Invalid variant'});
    }

    const prompt = buildPrompt(colorList, genre.trim(), Number(variant));

    const url = buildImageUrl(prompt);

    try {
        const response = await fetch(url, {
            headers: {Authorization: `Bearer ${process.env.POLLINATIONS_KEY}`}
        });

        if (!response.ok) {
            const text = await response.text();
            console.error('pollinations error:', response.status, text);
            return res.status(500).json({error: 'Image generation failed'});
        }

        const buffer = await response.arrayBuffer();
        res.setHeader('Content-Type', 'image/jpeg');
        res.send(Buffer.from(buffer));
    } catch (err) {
        console.error('generate-image error:', err);
        res.status(500).json({error: 'Image generation failed'});
    }
}