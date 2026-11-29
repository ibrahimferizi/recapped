import {createHash, createHmac, randomInt, timingSafeEqual} from 'node:crypto';
import {emailKey} from './queue.js';
import {dayKey} from './time.js';

const PREFIX = 'recapped:access';
const COUNTER_TTL_SECONDS = 172800;

function sameHash(a, b) {
    const left = Buffer.from(String(a), 'hex');
    const right = Buffer.from(String(b), 'hex');

    return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

export function createCodes({
                                redis,
                                secret,
                                now = () => new Date(),
                                random = randomInt,
                                ttlSeconds = 600,
                                maxAttempts = 5,
                                cooldownSeconds = 60,
                                dailyCap = 200
                            }) {
    if (typeof secret !== 'string' || secret.length < 16) {
        throw new Error('The code secret must be a string of at least 16 characters');
    }

    const idFor = email => createHash('sha256').update(emailKey(email)).digest('hex');
    const digest = (id, code) => createHmac('sha256', secret).update(`${id}:${code}`).digest('hex');
    const counterKey = () => `${PREFIX}:mailcount:${dayKey(now())}`;
    const keysFor = id => ({
        code: `${PREFIX}:code:${id}`,
        attempts: `${PREFIX}:attempts:${id}`,
        cooldown: `${PREFIX}:cooldown:${id}`
    });

    function generate() {
        return String(random(0, 1000000)).padStart(6, '0');
    }

    async function issue({email, name = ''}) {
        const id = idFor(email);
        const keys = keysFor(id);
        const free = await redis.set(keys.cooldown, 1, {nx: true, ex: cooldownSeconds});

        if (!free) {
            const left = await redis.ttl(keys.cooldown);

            return {ok: false, reason: 'COOLDOWN', retryAfter: left > 0 ? left : cooldownSeconds};
        }

        const counter = counterKey();
        const sent = await redis.incr(counter);

        await redis.expire(counter, COUNTER_TTL_SECONDS);

        if (sent > dailyCap) {
            await redis.decr(counter);
            await redis.del(keys.cooldown);

            return {ok: false, reason: 'DAILY_CAP'};
        }

        const code = generate();

        await redis.del(keys.attempts);
        await redis.set(keys.code, JSON.stringify({hash: digest(id, code), name: String(name)}), {ex: ttlSeconds});

        return {ok: true, code};
    }

    async function revoke(email) {
        const keys = keysFor(idFor(email));

        await redis.del(keys.code, keys.attempts, keys.cooldown);
        await redis.decr(counterKey());
    }

    async function verify({email, code}) {
        const id = idFor(email);
        const keys = keysFor(id);
        const raw = await redis.get(keys.code);

        if (!raw) {
            return {ok: false, reason: 'MISSING'};
        }

        const attempts = await redis.incr(keys.attempts);

        await redis.expire(keys.attempts, ttlSeconds);

        if (attempts > maxAttempts) {
            await redis.del(keys.code);

            return {ok: false, reason: 'LOCKED'};
        }

        const record = typeof raw === 'string' ? JSON.parse(raw) : raw;

        if (!sameHash(digest(id, String(code).replace(/\s/g, '')), record.hash)) {
            return {ok: false, reason: 'WRONG', attemptsLeft: Math.max(0, maxAttempts - attempts)};
        }

        await redis.del(keys.code, keys.attempts);

        return {ok: true, name: record.name};
    }

    return {issue, verify, revoke};
}