import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DashError, createTokenVault, createSpotifyDash} from '../lib/spotifyDash.js';

const SECRET = 'ab'.repeat(32);
const APP = 'app-client';
const OAUTH = 'oauth-client';
const TOKEN_KEY = 'recapped:access:dash:token';
const USERS_URL = `https://developer.spotify.com/api/ws4d/warp/clients/${APP}/users`;
const LIST_URL = `https://developer.spotify.com/api/s4d/warp/clients/${APP}/users`;

function fakeRedis() {
    const data = new Map();
    const redis = {
        data,
        failSetFor: null,

        async get(key) {
            return data.has(key) ? data.get(key) : null;
        },

        async set(key, value, options = {}) {
            if (redis.failSetFor === key) {
                throw new Error('redis down');
            }

            if (options.nx && data.has(key)) {
                return null;
            }

            data.set(key, value);

            return 'OK';
        },

        async eval(script, keys, args) {
            if (data.get(keys[0]) === args[0]) {
                data.delete(keys[0]);
                return 1;
            }

            return 0;
        }
    };

    return redis;
}

function member(name) {
    return {
        id: `id-${name}`,
        name,
        email: `${name}@example.com`,
        clientId: APP,
        createdAt: '2026-11-28T00:00:00.000Z',
        needsAnonymization: false
    };
}

function respond(status, body) {
    return {
        ok: status < 400,
        status,
        json: async () => body,
        text: async () => JSON.stringify(body)
    };
}

function fakeSpotify(names) {
    const state = {
        users: names.map(member),
        valid: new Set(['rt0']),
        access: null,
        counter: 0,
        nextId: 1,
        limit: 5,
        failDelete: new Set(),
        rateLimit: null,
        rateStatus: 400,
        created: 0,
        calls: []
    };

    async function fetch(url, options = {}) {
        const method = options.method || 'GET';

        state.calls.push(`${method} ${url}`);

        if (url === 'https://accounts.spotify.com/api/token') {
            const refresh = new URLSearchParams(String(options.body)).get('refresh_token');

            if (!state.valid.has(refresh)) {
                return respond(400, {error: 'invalid_grant'});
            }

            state.valid.delete(refresh);
            state.counter += 1;
            state.access = `at${state.counter}`;
            state.valid.add(`rt${state.counter}`);

            return respond(200, {access_token: state.access, refresh_token: `rt${state.counter}`, expires_in: 3600});
        }

        if (options.headers?.Authorization !== `Bearer ${state.access}`) {
            return respond(401, {error: 'unauthorized'});
        }

        if (method === 'GET' && url === LIST_URL) {
            return respond(200, {users: state.users});
        }

        if (method === 'POST' && url === USERS_URL) {
            if (state.rateLimit !== null && state.created >= state.rateLimit) {
                return respond(state.rateStatus, {message: 'You can\'t add more than 5 users to an App in a 24 hour period.'});
            }

            if (state.users.length >= state.limit) {
                return respond(400, {error: 'limit reached'});
            }

            const {name, email} = JSON.parse(options.body);

            state.created += 1;
            state.users.push({
                id: `new-${state.nextId++}`,
                name,
                email,
                clientId: APP,
                createdAt: '2026-11-28T00:05:00.000Z'
            });

            return respond(201, {ok: true});
        }

        if (method === 'DELETE' && url.startsWith(`${USERS_URL}/id/`)) {
            const id = decodeURIComponent(url.slice(USERS_URL.length + 4));

            if (state.failDelete.has(id)) {
                return respond(500, {error: 'boom'});
            }

            const index = state.users.findIndex(user => user.id === id);

            if (index === -1) {
                return respond(404, {error: 'not found'});
            }

            state.users.splice(index, 1);

            return respond(200, {});
        }

        return respond(404, {error: 'unknown route'});
    }

    return {state, fetch};
}

function setup({names = [], protectedEmails = ['owner@example.com'], limit = 5} = {}) {
    const redis = fakeRedis();
    const spotify = fakeSpotify(names);
    const vault = createTokenVault({redis, secretKey: SECRET});
    const dash = createSpotifyDash({
        redis,
        secretKey: SECRET,
        oauthClientId: OAUTH,
        appClientId: APP,
        protectedEmails,
        limit,
        fetchImpl: spotify.fetch
    });

    return {redis, spotify, vault, dash};
}

async function rejectsWith(promise, code) {
    await assert.rejects(promise, error => error instanceof DashError && error.code === code);
}

function writes(spotify) {
    return spotify.state.calls.filter(call => call.startsWith('POST https://developer') || call.startsWith('DELETE'));
}

test('the stored token is encrypted', async () => {
    const {redis, vault} = setup();

    await vault.save('rt0');

    assert.ok(redis.data.get(TOKEN_KEY).startsWith('v1.'));
    assert.ok(!redis.data.get(TOKEN_KEY).includes('rt0'));
    assert.equal(await vault.load(), 'rt0');
});

test('a session saves the rotated token before the task runs', async () => {
    const {vault, dash} = setup();
    let seen;

    await vault.save('rt0');
    await dash.withSession(async () => {
        seen = await vault.load();
    });

    assert.equal(seen, 'rt1');
});

test('the token chain keeps going across sessions', async () => {
    const {spotify, vault, dash} = setup();

    await vault.save('rt0');
    await dash.withSession(async () => {
    });
    await dash.withSession(async () => {
    });

    assert.equal(await vault.load(), 'rt2');
    assert.equal(spotify.state.calls.filter(call => call.includes('accounts.spotify.com')).length, 2);
});

test('a missing token fails before any network call', async () => {
    const {spotify, dash} = setup();

    await rejectsWith(dash.withSession(async () => {
    }), 'NO_TOKEN');
    assert.deepEqual(spotify.state.calls, []);
});

test('an invalid token is reported and the lock is released', async () => {
    const {vault, dash} = setup();

    await vault.save('dead-token');
    await rejectsWith(dash.withSession(async () => {
    }), 'INVALID_GRANT');
    assert.ok(await vault.acquire());
});

test('a second run is refused while the lock is held', async () => {
    const {spotify, vault, dash} = setup();

    await vault.save('rt0');
    await vault.acquire();
    await rejectsWith(dash.withSession(async () => {
    }), 'LOCKED');
    assert.deepEqual(spotify.state.calls, []);
});

test('the lock is released when the task fails', async () => {
    const {vault, dash} = setup();

    await vault.save('rt0');
    await assert.rejects(dash.withSession(async () => {
        throw new Error('task failed');
    }), /task failed/);
    assert.ok(await vault.acquire());
});

test('if the rotated token cannot be saved the task never runs', async () => {
    const {redis, vault, dash} = setup();
    let ran = false;

    await vault.save('rt0');
    redis.failSetFor = TOKEN_KEY;
    await rejectsWith(dash.withSession(async () => {
        ran = true;
    }), 'TOKEN_SAVE_FAILED');
    assert.equal(ran, false);
});

test('list returns only the fields we use', async () => {
    const {vault, dash} = setup({names: ['a']});

    await vault.save('rt0');

    const users = await dash.withSession(api => api.list());

    assert.deepEqual(users, [{id: 'id-a', name: 'a', email: 'a@example.com', createdAt: '2026-11-28T00:00:00.000Z'}]);
});

test('apply removes first, then adds, and a second run does nothing', async () => {
    const {spotify, vault, dash} = setup({names: ['owner', 'a', 'b', 'c', 'd']});
    const plan = {
        remove: [{email: 'a@example.com'}, {email: 'b@example.com'}],
        add: [{email: 'e@example.com', name: 'E'}, {email: 'f@example.com', name: 'F'}]
    };

    await vault.save('rt0');

    const first = await dash.withSession(api => api.apply(plan));
    const callsAfterFirst = writes(spotify).length;

    assert.deepEqual(first.removed, ['a@example.com', 'b@example.com']);
    assert.deepEqual(first.added, ['e@example.com', 'f@example.com']);
    assert.deepEqual(first.failed, []);
    assert.deepEqual(first.after.map(user => user.email).sort(), [
        'c@example.com', 'd@example.com', 'e@example.com', 'f@example.com', 'owner@example.com'
    ]);

    const writeCalls = writes(spotify);
    const lastDelete = writeCalls.map(call => call.startsWith('DELETE')).lastIndexOf(true);
    const firstPost = writeCalls.findIndex(call => call.startsWith('POST'));

    assert.ok(lastDelete < firstPost);

    const second = await dash.withSession(api => api.apply(plan));

    assert.equal(writes(spotify).length, callsAfterFirst);
    assert.deepEqual(second.failed, []);
});

test('a protected user is never removed', async () => {
    const {spotify, vault, dash} = setup({names: ['owner', 'a']});

    await vault.save('rt0');

    const result = await dash.withSession(api => api.apply({remove: [{email: 'OWNER@example.com'}]}));

    assert.deepEqual(result.failed, [{email: 'OWNER@example.com', op: 'remove', code: 'PROTECTED'}]);
    assert.equal(spotify.state.calls.filter(call => call.startsWith('DELETE')).length, 0);
    assert.equal(result.after.length, 2);
});

test('nobody is added beyond the slot limit', async () => {
    const {spotify, vault, dash} = setup({names: ['owner', 'a', 'b', 'c', 'd']});

    await vault.save('rt0');

    const result = await dash.withSession(api => api.apply({add: [{email: 'e@example.com'}]}));

    assert.deepEqual(result.failed, [{email: 'e@example.com', op: 'add', code: 'NO_ROOM'}]);
    assert.equal(writes(spotify).length, 0);
});

test('one failed removal does not stop the others and shows up in failed', async () => {
    const {spotify, vault, dash} = setup({names: ['owner', 'a', 'b']});

    spotify.state.failDelete.add('id-a');
    await vault.save('rt0');

    const result = await dash.withSession(api => api.apply({remove: [{email: 'a@example.com'}, {email: 'b@example.com'}]}));

    assert.deepEqual(result.removed, ['b@example.com']);
    assert.deepEqual(result.failed, [{
        email: 'a@example.com',
        op: 'remove',
        code: 'HTTP',
        status: 500,
        detail: '{"error":"boom"}'
    }]);
});

test('a dashboard rejection carries its status and never the access token', async () => {
    const {vault, dash} = setup({names: ['owner', 'a', 'b', 'c', 'd'], limit: 6});

    await vault.save('rt0');

    const result = await dash.withSession(api => api.apply({add: [{email: 'e@example.com'}]}));

    assert.deepEqual(result.failed, [{
        email: 'e@example.com',
        op: 'add',
        code: 'HTTP',
        status: 400,
        detail: '{"error":"limit reached"}'
    }]);

    await dash.withSession(async api => {
        await assert.rejects(api.add({email: 'e@example.com'}), error => {
            assert.equal(error.status, 400);
            assert.ok(!error.message.includes('at2'));
            assert.ok(!error.message.includes('at3'));

            return true;
        });
    });
});

test('names are trimmed, shortened and default to the email prefix', async () => {
    const {spotify, vault, dash} = setup({names: ['owner']});

    await vault.save('rt0');
    await dash.withSession(async api => {
        await api.add({email: ' x@example.com ', name: '   '});
        await api.add({email: 'y@example.com', name: 'n'.repeat(100)});
    });

    const added = spotify.state.users.slice(1);

    assert.equal(added[0].name, 'x');
    assert.equal(added[0].email, 'x@example.com');
    assert.equal(added[1].name.length, 60);
});

function build({redis, fetchImpl}) {
    return createSpotifyDash({
        redis,
        secretKey: SECRET,
        oauthClientId: OAUTH,
        appClientId: APP,
        fetchImpl
    });
}

test('a network failure while refreshing is reported and the stored token is kept', async () => {
    const {redis, vault} = setup();

    await vault.save('rt0');

    const before = redis.data.get(TOKEN_KEY);
    const offline = build({
        redis,
        fetchImpl: async () => {
            throw new TypeError('fetch failed');
        }
    });

    await rejectsWith(offline.withSession(async () => {
    }), 'NETWORK');
    assert.equal(redis.data.get(TOKEN_KEY), before);
    assert.ok(await vault.acquire());
});

test('a network failure during a dashboard call is reported', async () => {
    const {redis, spotify, vault} = setup({names: ['a']});

    await vault.save('rt0');

    const flaky = build({
        redis,
        fetchImpl: async (url, options) => {
            if (url.startsWith('https://developer.spotify.com')) {
                throw new TypeError('fetch failed');
            }

            return spotify.fetch(url, options);
        }
    });

    await rejectsWith(flaky.withSession(api => api.list()), 'NETWORK');
});

test('every request carries a timeout signal', async () => {
    const {redis, spotify, vault} = setup({names: ['a']});
    const signals = [];

    await vault.save('rt0');

    const watched = build({
        redis,
        fetchImpl: async (url, options) => {
            signals.push(options.signal);

            return spotify.fetch(url, options);
        }
    });

    await watched.withSession(api => api.list());
    assert.equal(signals.length, 2);
    assert.ok(signals.every(signal => signal instanceof AbortSignal));
});

test('non-GET dashboard calls send a JSON content type like the browser does', async () => {
    const {redis, spotify, vault} = setup({names: ['owner', 'a']});
    const seen = [];

    await vault.save('rt0');

    const watched = build({
        redis,
        fetchImpl: async (url, options) => {
            seen.push({method: options.method, type: options.headers['Content-Type']});

            return spotify.fetch(url, options);
        }
    });

    await watched.withSession(api => api.apply({remove: [{email: 'a@example.com'}]}));

    assert.deepEqual(seen.filter(call => call.method === 'DELETE'), [{method: 'DELETE', type: 'application/json'}]);
    assert.ok(seen.filter(call => call.method === 'GET').every(call => call.type === undefined));
});

test('a removal goes to the users/id path the dashboard itself uses', async () => {
    const {spotify, vault, dash} = setup({names: ['owner', 'a']});

    await vault.save('rt0');

    const result = await dash.withSession(api => api.apply({remove: [{email: 'a@example.com'}]}));

    assert.deepEqual(result.removed, ['a@example.com']);
    assert.ok(spotify.state.calls.includes(`DELETE ${USERS_URL}/id/id-a`));
    assert.ok(!spotify.state.calls.includes(`DELETE ${USERS_URL}/id-a`));
});

test('a rate limit stops further adds, defers them and is not counted as a failure', async () => {
    const {spotify, vault, dash} = setup({names: ['owner']});

    spotify.state.rateLimit = 1;
    await vault.save('rt0');

    const result = await dash.withSession(api => api.apply({
        add: [{email: 'a@example.com'}, {email: 'b@example.com'}, {email: 'c@example.com'}]
    }));

    assert.deepEqual(result.created, ['a@example.com']);
    assert.deepEqual(result.added, ['a@example.com']);
    assert.deepEqual(result.deferred, ['b@example.com', 'c@example.com']);
    assert.deepEqual(result.failed, []);
    assert.equal(spotify.state.calls.filter(call => call.startsWith(`POST ${USERS_URL}`)).length, 2);
});

test('a 429 from the dashboard is treated as a rate limit too', async () => {
    const {spotify, vault, dash} = setup({names: ['owner']});

    spotify.state.rateLimit = 0;
    spotify.state.rateStatus = 429;
    await vault.save('rt0');

    const result = await dash.withSession(api => api.apply({add: [{email: 'a@example.com'}]}));

    assert.deepEqual(result.deferred, ['a@example.com']);
    assert.deepEqual(result.failed, []);
});

test('people already on the dashboard count as added but not as created', async () => {
    const {vault, dash} = setup({names: ['owner', 'a']});

    await vault.save('rt0');

    const result = await dash.withSession(api => api.apply({add: [{email: 'a@example.com'}]}));

    assert.deepEqual(result.added, ['a@example.com']);
    assert.deepEqual(result.created, []);
    assert.deepEqual(result.deferred, []);
});