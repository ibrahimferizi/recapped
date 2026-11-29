import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHandler} from '../api/access.js';
import {createAccessStore} from '../lib/accessStore.js';
import {createCodes} from '../lib/code.js';
import {MailError} from '../lib/mail.js';

function fakeRedis(clock) {
    const data = new Map();
    const hashes = new Map();

    function live(key) {
        const entry = data.get(key);

        if (entry && entry.expiresAt !== null && entry.expiresAt <= clock.ms) {
            data.delete(key);

            return null;
        }

        return entry || null;
    }

    function hash(key) {
        if (!hashes.has(key)) {
            hashes.set(key, new Map());
        }

        return hashes.get(key);
    }

    function bump(key, step) {
        const entry = live(key);
        const value = (entry ? Number(entry.value) : 0) + step;

        data.set(key, {value, expiresAt: entry ? entry.expiresAt : null});

        return value;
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
            return keys.reduce((count, key) => count + (data.delete(key) ? 1 : 0), 0);
        },

        async incr(key) {
            return bump(key, 1);
        },

        async decr(key) {
            return bump(key, -1);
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
        },

        async hget(key, field) {
            return hash(key).get(field) ?? null;
        },

        async hset(key, fields) {
            for (const [field, value] of Object.entries(fields)) {
                hash(key).set(field, value);
            }

            return Object.keys(fields).length;
        },

        async hgetall(key) {
            return hashes.has(key) && hash(key).size ? Object.fromEntries(hash(key)) : null;
        },

        async hdel(key, field) {
            return hash(key).delete(field) ? 1 : 0;
        }
    };
}

function mockRes() {
    const res = {statusCode: null, body: null, headers: {}};

    res.setHeader = (name, value) => {
        res.headers[name] = value;
    };
    res.status = code => {
        res.statusCode = code;

        return res;
    };
    res.json = body => {
        res.body = body;

        return res;
    };

    return res;
}

function setup({dailyCap = 200, guardOverride, protectedEmails = []} = {}) {
    const clock = {ms: Date.parse('2026-11-28T11:00:00Z')};
    const redis = fakeRedis(clock);
    const mails = [];
    const logs = [];
    const guardCalls = [];
    const state = {mailError: null};
    let tokens = 0;
    const store = createAccessStore({redis, now: () => clock.ms, randomToken: () => `token-${++tokens}`});
    const codes = createCodes({
        redis,
        secret: 'a-long-enough-secret-for-tests',
        now: () => new Date(clock.ms),
        dailyCap
    });
    const mailer = {
        async send(mail) {
            if (state.mailError) {
                throw state.mailError;
            }

            mails.push(mail);

            return {id: 'm'};
        }
    };
    const guard = guardOverride || (async (req, res, options) => {
        guardCalls.push(options);

        return {};
    });
    const handler = createHandler({guard, store, codes, mailer, protectedEmails, log: line => logs.push(line)});

    async function call(body, method = 'POST') {
        const res = mockRes();

        await handler({method, body}, res);

        return res;
    }

    function lastCode() {
        return mails.at(-1).text.match(/\b\d{6}\b/)[0];
    }

    async function signIn(email, name = 'Ana') {
        clock.ms += 61000;
        await call({action: 'request', email, name});

        return call({action: 'verify', email, code: lastCode()});
    }

    return {clock, redis, store, mails, logs, guardCalls, state, call, lastCode, signIn};
}

test('requesting a code emails it to the normalized address and says nothing about the person', async () => {
    const {mails, call, lastCode} = setup();
    const res = await call({action: 'request', email: ' Ana@Example.com ', name: 'Ana'});

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, {ok: true, expiresInMinutes: 10});
    assert.equal(mails.length, 1);
    assert.equal(mails[0].to, 'ana@example.com');
    assert.match(lastCode(), /^\d{6}$/);
    assert.ok(!JSON.stringify(res.body).includes(lastCode()));
    assert.equal(res.headers['Cache-Control'], 'no-store');
});

test('a bad email, a missing body and an unknown action are all 400', async () => {
    const {mails, call} = setup();

    for (const email of ['nope', 'a@b', '', null, 42, 'a@b.com, c@d.com', `${'x'.repeat(250)}@example.com`]) {
        assert.equal((await call({action: 'request', email})).statusCode, 400);
    }

    assert.equal((await call(undefined)).statusCode, 400);
    assert.equal((await call({action: 'drop tables', email: 'a@example.com'})).statusCode, 400);
    assert.equal((await call({action: 'constructor', email: 'a@example.com'})).statusCode, 400);
    assert.equal(mails.length, 0);
});

test('each action is limited per IP with its own key', async () => {
    const {guardCalls, call, lastCode} = setup();

    await call({action: 'request', email: 'a@example.com'});
    await call({action: 'verify', email: 'a@example.com', code: lastCode()});
    await call({action: 'status', email: 'a@example.com', token: 'x'});

    const keys = guardCalls.filter(options => options.ipLimit).map(options => options.ipLimit.key);

    assert.deepEqual(keys, ['access-request', 'access-verify', 'access-status']);
    assert.ok(guardCalls.every(options => options.method === 'POST'));
});

test('when the guard refuses, nothing else runs', async () => {
    const {mails, call} = setup({
        guardOverride: async (req, res) => {
            res.status(429).json({error: 'Too many requests, slow down'});

            return null;
        }
    });
    const res = await call({action: 'request', email: 'a@example.com'});

    assert.equal(res.statusCode, 429);
    assert.equal(mails.length, 0);
});

test('asking again too soon gets 429 with the wait and sends nothing', async () => {
    const {mails, clock, call} = setup();

    await call({action: 'request', email: 'a@example.com'});
    clock.ms += 20000;

    const res = await call({action: 'request', email: 'a@example.com'});

    assert.equal(res.statusCode, 429);
    assert.equal(res.body.retryAfter, 40);
    assert.equal(mails.length, 1);
});

test('a failed email gives the code back so the person can retry at once', async () => {
    const {mails, logs, state, call} = setup();

    state.mailError = new MailError('SEND_FAILED', 'Gmail refused');

    const failed = await call({action: 'request', email: 'a@example.com'});

    assert.equal(failed.statusCode, 502);
    assert.ok(logs.some(line => line.includes('access_mail_failed') && line.includes('SEND_FAILED')));

    state.mailError = null;

    const retried = await call({action: 'request', email: 'a@example.com'});

    assert.equal(retried.statusCode, 200);
    assert.equal(mails.length, 1);
});

test('the daily cap answers 503 and sends nothing', async () => {
    const {mails, call} = setup({dailyCap: 1});

    await call({action: 'request', email: 'a@example.com'});

    const res = await call({action: 'request', email: 'b@example.com'});

    assert.equal(res.statusCode, 503);
    assert.equal(mails.length, 1);
});

test('the right code puts the person in the queue and returns a token', async () => {
    const {signIn} = setup();
    const res = await signIn('ana@example.com');

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, {
        state: 'queued',
        position: 1,
        day: '2026-11-29',
        token: 'token-1',
        email: 'ana@example.com'
    });
});

test('a wrong code is 400 with the attempts left, and five misses lock it', async () => {
    const {call} = setup();

    await call({action: 'request', email: 'a@example.com'});

    const first = await call({action: 'verify', email: 'a@example.com', code: '000000'});

    assert.equal(first.statusCode, 400);
    assert.equal(first.body.attemptsLeft, 4);

    for (let i = 0; i < 4; i++) {
        await call({action: 'verify', email: 'a@example.com', code: '000000'});
    }

    assert.equal((await call({action: 'verify', email: 'a@example.com', code: '000000'})).statusCode, 429);
});

test('an expired or never requested code is 400', async () => {
    const {clock, call, lastCode} = setup();

    assert.equal((await call({action: 'verify', email: 'a@example.com', code: '123456'})).statusCode, 400);

    await call({action: 'request', email: 'a@example.com'});

    const code = lastCode();

    clock.ms += 601000;
    assert.equal((await call({action: 'verify', email: 'a@example.com', code})).statusCode, 400);
});

test('the second person is second in line', async () => {
    const {signIn} = setup();

    await signIn('a@example.com', 'A');

    const res = await signIn('b@example.com', 'B');

    assert.equal(res.body.position, 2);
});

test('someone who is already in is told so instead of being queued', async () => {
    const {store, signIn} = setup();

    await signIn('ana@example.com');
    await store.settle({today: '2026-11-28', added: ['ana@example.com']});

    const res = await signIn('ana@example.com');

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.state, 'active');
    assert.equal(res.body.startDay, '2026-11-28');
    assert.equal((await store.snapshot()).queue.length, 0);
});

test('status needs the token and follows the person through the batch', async () => {
    const {store, call, signIn} = setup();
    const {body} = await signIn('ana@example.com');

    const waiting = await call({action: 'status', email: 'ana@example.com', token: body.token});

    assert.equal(waiting.statusCode, 200);
    assert.equal(waiting.body.state, 'queued');

    assert.equal((await call({action: 'status', email: 'ana@example.com', token: 'wrong'})).statusCode, 404);
    assert.equal((await call({action: 'status', email: 'other@example.com', token: body.token})).statusCode, 404);

    await store.settle({today: '2026-11-29', added: ['ana@example.com']});

    const active = await call({action: 'status', email: 'ana@example.com', token: body.token});

    assert.deepEqual(active.body, {state: 'active', startDay: '2026-11-29'});
});

test('an unexpected failure is 503 and logs only the kind of error', async () => {
    const {logs, store, call} = setup();

    store.status = async () => {
        throw new Error('redis down for ana@example.com');
    };

    const res = await call({action: 'status', email: 'ana@example.com', token: 'x'});

    assert.equal(res.statusCode, 503);
    assert.ok(logs.every(line => !line.includes('ana@example.com')));
});

test('names are cleaned before they are stored', async () => {
    const {store, call, lastCode} = setup();

    await call({action: 'request', email: 'a@example.com', name: `  Ana\u0000\n${'x'.repeat(100)}  `});
    await call({action: 'verify', email: 'a@example.com', code: lastCode()});

    const [person] = (await store.snapshot()).queue;

    assert.equal(person.name.length, 60);
    assert.ok(!/[\u0000-\u001f]/.test(person.name));
});

test('a protected email is told it already has permanent access and is never queued', async () => {
    const {store, signIn} = setup({protectedEmails: ['Owner@Example.com']});
    const res = await signIn('owner@example.com', 'Owner');

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, {state: 'protected', email: 'owner@example.com'});
    assert.deepEqual(await store.snapshot(), {active: [], queue: []});
});

test('asking for a code looks the same for a protected email, so nothing leaks before verification', async () => {
    const {mails, call} = setup({protectedEmails: ['owner@example.com']});
    const res = await call({action: 'request', email: 'owner@example.com'});

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, {ok: true, expiresInMinutes: 10});
    assert.equal(mails.length, 1);
});

test('other emails are still queued when some are protected', async () => {
    const {signIn} = setup({protectedEmails: ['owner@example.com']});
    const res = await signIn('friend@example.com', 'Friend');

    assert.equal(res.body.state, 'queued');
});