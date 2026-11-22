import dotenv from 'dotenv';

dotenv.config({path: '.env.local', quiet: true, override: true});
import {Redis} from '@upstash/redis';

import {isAllowedOrigin, clientIp, getCookie} from './request.js';
import {createGuard} from './guard.js';

export {isProd, isAllowedOrigin, clientIp, getCookie} from './request.js';

export const redis = new Redis({
    url: process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN,
});

const RATE_LIMIT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return count
`;

export async function isRateLimited(key, limit, windowSeconds) {
    const count = await redis.eval(RATE_LIMIT_SCRIPT, [key], [windowSeconds]);
    return count > limit;
}

export const guard = createGuard({
    isAllowedOrigin,
    clientIp,
    getCookie,
    isRateLimited,
    sessionExists: sessionId => redis.exists(`session:${sessionId}`)
});