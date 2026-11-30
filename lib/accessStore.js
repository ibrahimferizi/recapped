import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {emailKey, sortQueue, estimateDay} from './queue.js';
import {dayKey, addDays} from './time.js';

const PEOPLE_KEY = 'recapped:access:people';
const CAPACITY_KEY = 'recapped:access:capacity';
const LAST_RUN_KEY = 'recapped:access:lastrun';
const ADDS_KEY = 'recapped:access:adds';
const ADD_WINDOW_MS = 24 * 60 * 60 * 1000 + 5 * 60 * 1000;
const ADD_HISTORY_MS = 2 * 24 * 60 * 60 * 1000;
const MAX_NAME_LENGTH = 60;

const hashToken = token => createHash('sha256').update(token).digest('hex');
const parse = value => typeof value === 'string' ? JSON.parse(value) : value;
const newToken = () => randomBytes(24).toString('base64url');

function sameHash(a, b) {
    const left = Buffer.from(String(a), 'hex');
    const right = Buffer.from(String(b), 'hex');

    return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

function cleanName(name, key) {
    return String(name || '').trim().slice(0, MAX_NAME_LENGTH) || key.split('@')[0];
}

export function createAccessStore({
                                      redis,
                                      now = () => Date.now(),
                                      randomToken = newToken,
                                      maxCapacity = 4,
                                      addLimit = 5,
                                      addWindowMs = ADD_WINDOW_MS
                                  }) {
    async function readRecord(key) {
        const raw = await redis.hget(PEOPLE_KEY, key);

        return raw ? parse(raw) : null;
    }

    async function writeRecord(key, record) {
        await redis.hset(PEOPLE_KEY, {[key]: JSON.stringify(record)});
    }

    async function loadAll() {
        const all = await redis.hgetall(PEOPLE_KEY);

        return Object.values(all || {}).map(parse);
    }

    async function capacity() {
        const raw = await redis.get(CAPACITY_KEY);
        const value = Number(raw);

        return raw !== null && raw !== undefined && Number.isInteger(value) && value >= 0 && value <= maxCapacity ? value : maxCapacity;
    }

    async function describe(record) {
        if (record.status === 'active') {
            return {state: 'active', startDay: record.startDay};
        }

        if (record.status === 'ended') {
            return {state: 'ended', endedDay: record.endedDay};
        }

        const [records, slots] = await Promise.all([loadAll(), capacity()]);
        const queue = sortQueue(records.filter(person => person.status === 'queued'));
        const position = queue.findIndex(person => person.email === record.email) + 1;

        return {
            state: 'queued',
            position,
            day: estimateDay({today: dayKey(new Date(now())), position, capacity: slots})
        };
    }

    async function join({email, name = ''}) {
        const key = emailKey(email);
        const existing = await readRecord(key);
        const token = randomToken();
        const tokenHash = hashToken(token);
        const record = existing && existing.status !== 'ended'
            ? {...existing, tokenHash}
            : {email: key, name: cleanName(name, key), requestedAt: now(), status: 'queued', tokenHash};

        await writeRecord(key, record);

        return {...await describe(record), token};
    }

    async function status({email, token}) {
        const record = await readRecord(emailKey(email));

        if (!record || typeof token !== 'string' || !sameHash(hashToken(token), record.tokenHash)) {
            return null;
        }

        return describe(record);
    }

    async function snapshot() {
        const records = await loadAll();

        return {
            active: records
                .filter(person => person.status === 'active')
                .map(({email, name, startDay, requestedAt}) => ({email, name, startDay, requestedAt})),
            queue: records
                .filter(person => person.status === 'queued')
                .map(({email, name, requestedAt}) => ({email, name, requestedAt}))
        };
    }

    async function settle({today, removed = [], added = []}) {
        for (const email of removed) {
            const key = emailKey(email);
            const record = await readRecord(key);

            if (record && record.status === 'active') {
                await writeRecord(key, {...record, status: 'ended', endedDay: today});
            }
        }

        for (const email of added) {
            const key = emailKey(email);
            const record = await readRecord(key);

            if (record && record.status !== 'active') {
                await writeRecord(key, {...record, status: 'active', startDay: today});
            }
        }
    }

    async function readAdds() {
        const raw = await redis.get(ADDS_KEY);
        const list = raw ? parse(raw) : [];

        return Array.isArray(list) ? list.filter(Number.isFinite) : [];
    }

    async function addBudget() {
        const cutoff = now() - addWindowMs;
        const recent = (await readAdds()).filter(time => time > cutoff);

        return Math.max(0, addLimit - recent.length);
    }

    async function recordAdds(count) {
        if (!count) {
            return;
        }

        const at = now();
        const kept = (await readAdds()).filter(time => time > at - ADD_HISTORY_MS);

        await redis.set(ADDS_KEY, JSON.stringify([...kept, ...Array(count).fill(at)]));
    }

    async function recordRun(entry) {
        await redis.set(LAST_RUN_KEY, JSON.stringify({at: new Date(now()).toISOString(), ...entry}));
    }

    async function lastRun() {
        const raw = await redis.get(LAST_RUN_KEY);

        return raw ? parse(raw) : null;
    }

    async function purge({today, keepDays = 30}) {
        const cutoff = addDays(today, -keepDays);
        const stale = (await loadAll()).filter(person => person.status === 'ended' && person.endedDay <= cutoff);

        for (const person of stale) {
            await redis.hdel(PEOPLE_KEY, person.email);
        }

        return stale.map(person => person.email);
    }

    return {join, status, snapshot, settle, purge, capacity, addBudget, recordAdds, recordRun, lastRun};
}