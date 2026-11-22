import {redis, isProd, guard, getCookie} from '../lib/shared.js';

export default async function handler(req, res) {
    if (!(await guard(req, res, {method: 'POST'}))) {
        return;
    }

    const sessionId = getCookie(req, 'session_id');

    if (sessionId) {
        await redis.del(`session:${sessionId}`);
    }

    res.setHeader('Set-Cookie', [
        `session_id=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${isProd ? '; Secure' : ''}`
    ]);

    res.status(200).json({ok: true});
}