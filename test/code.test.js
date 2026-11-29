import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCodes} from '../lib/code.js';

const SECRET = 'a-long-enough-secret-for-tests';

function fakeRedis(clock) {
    const data = new Map();

    function live(key) {
        const entry = data.get(key);

        if (entry && entry.expiresAt !== null && entry.expiresAt <= clock.ms) {
            data.delete(key);

            return null;
        }

        return entry || null;
    }

    return {
        data,

        async get(key) {
            return live(key)?.value ?? null;
        },

        async set(key, value, options = {}) {
            if (options.nx && live(key)) {
                return null;
            }

            data.set(key, {value, expiresAt: options.ex ? clock.ms + options.ex * 1000 : null});

            return 'OK';
        },

        async del(...keys) {
            let removed = 0;

            for (const key of keys) {
                removed += data.delete(key) ? 1 : 0;
            }

            return removed;
        },

        async incr(key) {
            const entry = live(key);
            const value = (entry ? Number(entry.value) : 0) + 1;

            data.set(key, {value, expiresAt: entry ? entry.expiresAt : null});

            return value;
        },

        async decr(key) {
            const entry = live(key);
            const value = (entry ? Number(entry.value) : 0) - 1;

            data.set(key, {value, expiresAt: entry ? entry.expiresAt : null});

            return value;
        },

        async expire(key, seconds) {
            const entry = live(key);

            if (entry) {
                entry.expiresAt = clock.ms + seconds * 1000;
            }

            return entry ? 1 : 0;
        },

        async ttl(key) {
            const entry = live(key);

            if (!entry) {
                return -2;
            }

            return entry.expiresAt === null ? -1 : Math.ceil((entry.expiresAt - clock.ms) / 1000);
        }
    };
}

function setup(options = {}) {
    const clock = {ms: Date.parse('2026-11-28T11:00:00Z')};
    const redis = fakeRedis(clock);
    const codes = createCodes({redis, secret: SECRET, now: () => new Date(clock.ms), ...options});

    return {clock, redis, codes};
}

test('a fresh code is six digits and is not stored in the clear', async () => {
    const {redis, codes} = setup();
    const result = await codes.issue({email: 'a@example.com', name: 'Ana'});

    assert.equal(result.ok, true);
    assert.match(result.code, /^\d{6}$/);
    assert.ok([...redis.data.values()].every(entry => !String(entry.value).includes(result.code)));
});

test('codes are padded to six digits', async () => {
    const {codes} = setup({random: () => 42});
    const result = await codes.issue({email: 'a@example.com'});

    assert.equal(result.code, '000042');
});

test('the right code verifies once and returns the name', async () => {
    const {codes} = setup();
    const {code} = await codes.issue({email: 'a@example.com', name: 'Ana'});

    assert.deepEqual(await codes.verify({email: 'a@example.com', code}), {ok: true, name: 'Ana'});
    assert.deepEqual(await codes.verify({email: 'a@example.com', code}), {ok: false, reason: 'MISSING'});
});

test('emails match regardless of case and spaces, and so do pasted codes', async () => {
    const {codes} = setup();
    const {code} = await codes.issue({email: 'Ana@Example.com', name: 'Ana'});
    const result = await codes.verify({email: ' ana@example.com ', code: ` ${code.slice(0, 3)} ${code.slice(3)} `});

    assert.equal(result.ok, true);
});

test('a wrong code is refused and counts down the attempts', async () => {
    const {codes} = setup();

    await codes.issue({email: 'a@example.com'});

    assert.deepEqual(await codes.verify({email: 'a@example.com', code: '000000x'}), {
        ok: false,
        reason: 'WRONG',
        attemptsLeft: 4
    });
});

test('too many wrong attempts lock the code even for the right one', async () => {
    const {codes} = setup({random: () => 123456});
    const {code} = await codes.issue({email: 'a@example.com'});

    for (let i = 0; i < 5; i++) {
        assert.equal((await codes.verify({email: 'a@example.com', code: '999999'})).reason, 'WRONG');
    }

    assert.equal((await codes.verify({email: 'a@example.com', code})).reason, 'LOCKED');
    assert.equal((await codes.verify({email: 'a@example.com', code})).reason, 'MISSING');
});

test('a code expires after its lifetime', async () => {
    const {clock, codes} = setup();
    const {code} = await codes.issue({email: 'a@example.com'});

    clock.ms += 601 * 1000;
    assert.deepEqual(await codes.verify({email: 'a@example.com', code}), {ok: false, reason: 'MISSING'});
});

test('one code cannot verify another email', async () => {
    const {codes} = setup();
    const {code} = await codes.issue({email: 'a@example.com'});

    await codes.issue({email: 'b@example.com'});
    assert.equal((await codes.verify({email: 'b@example.com', code})).ok, false);
});

test('asking again too soon is refused with the time left', async () => {
    const {clock, codes} = setup();

    await codes.issue({email: 'a@example.com'});
    clock.ms += 20 * 1000;

    assert.deepEqual(await codes.issue({email: 'a@example.com'}), {ok: false, reason: 'COOLDOWN', retryAfter: 40});

    clock.ms += 41 * 1000;
    assert.equal((await codes.issue({email: 'a@example.com'})).ok, true);
});

test('a new code replaces the old one and resets the attempts', async () => {
    const {clock, codes} = setup({
        random: (() => {
            let next = 100000;

            return () => next++;
        })()
    });
    const first = await codes.issue({email: 'a@example.com'});

    await codes.verify({email: 'a@example.com', code: '999999'});
    clock.ms += 61 * 1000;

    const second = await codes.issue({email: 'a@example.com'});

    assert.equal((await codes.verify({email: 'a@example.com', code: first.code})).ok, false);
    assert.deepEqual(await codes.verify({email: 'a@example.com', code: second.code}), {ok: true, name: ''});
});

test('the daily cap stops sending and resets on the next Skopje day', async () => {
    const {clock, codes} = setup({dailyCap: 2});

    clock.ms = Date.parse('2026-11-28T22:30:00Z');
    assert.equal((await codes.issue({email: 'a@example.com'})).ok, true);
    assert.equal((await codes.issue({email: 'b@example.com'})).ok, true);
    assert.deepEqual(await codes.issue({email: 'c@example.com'}), {ok: false, reason: 'DAILY_CAP'});
    assert.equal((await codes.issue({email: 'c@example.com'})).ok, false);

    clock.ms = Date.parse('2026-11-28T23:30:00Z');
    assert.equal((await codes.issue({email: 'c@example.com'})).ok, true);
});

test('revoking frees the email to try again at once and gives the send back', async () => {
    const {codes} = setup({dailyCap: 1});

    await codes.issue({email: 'a@example.com'});
    await codes.revoke('a@example.com');

    assert.equal((await codes.verify({email: 'a@example.com', code: '123456'})).reason, 'MISSING');
    assert.equal((await codes.issue({email: 'a@example.com'})).ok, true);
});

test('the secret must be long enough', () => {
    assert.throws(() => createCodes({redis: {}, secret: 'short'}), /at least 16/);
    assert.throws(() => createCodes({redis: {}}), /at least 16/);
});