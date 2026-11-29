import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHandler} from '../api/cron/batch.js';

const SECRET = 'a-cron-secret-that-is-long-enough';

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

function setup({cronSecret = SECRET, run} = {}) {
    const calls = [];
    const logs = [];
    const runner = {
        async run() {
            calls.push('run');

            return run ? run() : {today: '2026-11-29', added: 1};
        }
    };
    const handler = createHandler({runner, cronSecret, log: line => logs.push(line)});

    async function call(headers = {}, method = 'GET') {
        const res = mockRes();

        await handler({method, headers}, res);

        return res;
    }

    return {calls, logs, call};
}

test('the right bearer secret runs the batch and returns the summary', async () => {
    const {calls, call} = setup();
    const res = await call({authorization: `Bearer ${SECRET}`});

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, {today: '2026-11-29', added: 1});
    assert.deepEqual(calls, ['run']);
    assert.equal(res.headers['Cache-Control'], 'no-store');
});

test('a missing or wrong secret is 401 and runs nothing', async () => {
    const {calls, call} = setup();

    for (const headers of [{}, {authorization: ''}, {authorization: SECRET}, {authorization: 'Bearer nope'}, {authorization: `Bearer ${SECRET} `}]) {
        assert.equal((await call(headers)).statusCode, 401);
    }

    assert.deepEqual(calls, []);
});

test('with no secret configured everything is refused, even an empty bearer', async () => {
    const {calls, call} = setup({cronSecret: undefined});

    assert.equal((await call({authorization: 'Bearer undefined'})).statusCode, 401);
    assert.equal((await call({authorization: 'Bearer '})).statusCode, 401);
    assert.deepEqual(calls, []);
});

test('only GET is accepted', async () => {
    const {calls, call} = setup();

    assert.equal((await call({authorization: `Bearer ${SECRET}`}, 'POST')).statusCode, 405);
    assert.deepEqual(calls, []);
});

test('a failing run is 500 with only the error code', async () => {
    const {logs, call} = setup({
        run() {
            const error = new Error('Spotify refused the stored refresh token for someone@example.com');

            error.code = 'INVALID_GRANT';

            throw error;
        }
    });
    const res = await call({authorization: `Bearer ${SECRET}`});

    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.body, {error: 'INVALID_GRANT'});
    assert.ok(logs.every(line => !line.includes('someone@example.com')));
});

test('a skipped run is still a 200', async () => {
    const {call} = setup({run: () => ({skipped: true})});
    const res = await call({authorization: `Bearer ${SECRET}`});

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, {skipped: true});
});