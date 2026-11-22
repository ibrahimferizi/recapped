export const isProd = process.env.VERCEL_ENV === 'production';

const PRODUCTION_ORIGIN = 'https://recapped-music.vercel.app';
const DEVELOPMENT_ORIGIN = 'http://127.0.0.1:3000';

function originOf(value) {
    try {
        return new URL(value).origin;
    } catch {
        return '';
    }
}

export function createOriginCheck(production) {
    const allowed = new Set([PRODUCTION_ORIGIN]);

    if (!production) {
        allowed.add(DEVELOPMENT_ORIGIN);
    }

    return req => {
        const origin = req.headers['origin'];

        if (origin) {
            return allowed.has(origin);
        }

        const referer = req.headers['referer'];

        return referer ? allowed.has(originOf(referer)) : false;
    };
}

export const isAllowedOrigin = createOriginCheck(isProd);

export function clientIp(req) {
    return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || 'unknown';
}

export function getCookie(req, name) {
    const header = req.headers.cookie || '';

    for (const part of header.split(';')) {
        const [key, ...rest] = part.trim().split('=');

        if (key === name) {
            try {
                return decodeURIComponent(rest.join('='));
            } catch {
                return undefined;
            }
        }
    }

    return undefined;
}