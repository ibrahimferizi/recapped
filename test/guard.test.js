import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createGuard} from '../lib/guard.js';

function setup(overrides = {}) {
    const calls = [];
    const deps = {
        isAllowedOrigin: () => true,
        clientIp: () => '1.2.3.4',
        getCookie: () => 'sid',
        isRateLimited: async (key, limit, windowSeconds) => {
            calls.push({key, limit, windowSeconds});
            return false;
        },
        sessionExists: async () => true,
        ...overrides
    };

    return {guard: createGuard(deps), calls};
}

function mockRes() {
    const res = {statusCode: null, body: null};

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

const POST = {method: 'POST'};

test('a request with a bad origin gets 403 before anything else runs', async () => {
    const {guard, calls} = setup({isAllowedOrigin: () => false});
    const res = mockRes();
    const result = await guard({method: 'GET'}, res, {
        method: 'POST',
        ipLimit: {key: 'x', limit: 1, windowSeconds: 60}
    });

    assert.equal(result, null);
    assert.equal(res.statusCode, 403);
    assert.equal(calls.length, 0);
});

test('the wrong method gets 405', async () => {
    const {guard} = setup();
    const res = mockRes();

    assert.equal(await guard({method: 'GET'}, res, {method: 'POST'}), null);
    assert.equal(res.statusCode, 405);
});

test('no method option allows any method', async () => {
    const {guard} = setup();

    assert.deepEqual(await guard({method: 'GET'}, mockRes(), {}), {sessionId: undefined});
});

test('the ip limit uses the expected key and returns 429 when exceeded', async () => {
    const {guard, calls} = setup({isRateLimited: async () => true});
    const res = mockRes();
    const result = await guard(POST, res, {ipLimit: {key: 'exchange', limit: 10, windowSeconds: 60}});

    assert.equal(result, null);
    assert.equal(res.statusCode, 429);
    assert.deepEqual(calls, []);
});

test('the ip limit key and numbers are passed through', async () => {
    const {guard, calls} = setup();

    await guard(POST, mockRes(), {ipLimit: {key: 'exchange', limit: 10, windowSeconds: 60}});

    assert.deepEqual(calls, [{key: 'rate:exchange:1.2.3.4', limit: 10, windowSeconds: 60}]);
});

test('without a session option no cookie is needed', async () => {
    const {guard} = setup({getCookie: () => undefined});

    assert.deepEqual(await guard(POST, mockRes(), {}), {sessionId: undefined});
});

test('a cookie session returns its id', async () => {
    const {guard} = setup();

    assert.deepEqual(await guard(POST, mockRes(), {session: 'cookie'}), {sessionId: 'sid'});
});

test('a missing cookie gets 401', async () => {
    const {guard} = setup({getCookie: () => undefined});
    const res = mockRes();

    assert.equal(await guard(POST, res, {session: 'cookie'}), null);
    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.body, {error: 'Not logged in'});
});

test('an active session must exist in storage', async () => {
    const missing = setup({sessionExists: async () => false});
    const res = mockRes();

    assert.equal(await missing.guard(POST, res, {session: 'active'}), null);
    assert.equal(res.statusCode, 401);

    const present = setup();

    assert.deepEqual(await present.guard(POST, mockRes(), {session: 'active'}), {sessionId: 'sid'});
});

test('a cookie session does not look up storage', async () => {
    let looked = false;
    const {guard} = setup({
        sessionExists: async () => {
            looked = true;
            return false;
        }
    });

    await guard(POST, mockRes(), {session: 'cookie'});

    assert.equal(looked, false);
});

test('the ip limit is checked before the session', async () => {
    const {guard} = setup({getCookie: () => undefined, isRateLimited: async () => true});
    const res = mockRes();

    await guard(POST, res, {
        ipLimit: {key: 'proxy-ip', limit: 30, windowSeconds: 60},
        session: 'cookie'
    });

    assert.equal(res.statusCode, 429);
});

test('the session limit is keyed by session id', async () => {
    const {guard, calls} = setup();

    await guard(POST, mockRes(), {
        session: 'cookie',
        sessionLimit: {key: 'proxy', limit: 60, windowSeconds: 60}
    });

    assert.deepEqual(calls, [{key: 'rate:proxy:sid', limit: 60, windowSeconds: 60}]);
});

test('exceeding the session limit gets 429', async () => {
    const {guard} = setup({isRateLimited: async key => key.startsWith('rate:proxy:')});
    const res = mockRes();

    assert.equal(await guard(POST, res, {
        session: 'cookie',
        sessionLimit: {key: 'proxy', limit: 60, windowSeconds: 60}
    }), null);
    assert.equal(res.statusCode, 429);
});