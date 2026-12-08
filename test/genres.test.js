import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
    createGenreLookup, pickArtist, extractTags, searchUrl, cacheKey, SLOT_SCRIPT, PENALTY_SCRIPT,
    BusyError, UpstreamError, HIT_TTL_SECONDS, MISS_TTL_SECONDS, GAP_MS, MAX_WAIT_MS, MAX_ATTEMPTS, PENALTY_MS
} from '../lib/genres.js';

function fakeRedis({wait = 0} = {}) {
    const store = new Map();
    const sets = [];
    const evals = [];

    return {
        store,
        sets,
        evals,
        get: async key => (store.has(key) ? store.get(key) : null),
        set: async (key, value, options) => {
            store.set(key, value);
            sets.push({key, value, options});
        },
        eval: async (script, keys, args) => {
            evals.push({script, keys, args});
            return script === SLOT_SCRIPT ? wait : 1;
        }
    };
}

function fakeFetch(responses) {
    const calls = [];
    const impl = async (url, options) => {
        calls.push({url, options});
        const next = responses.shift();

        if (next instanceof Error) {
            throw next;
        }

        return {
            ok: next.status === undefined || next.status < 400,
            status: next.status ?? 200,
            json: async () => next.body,
            text: async () => JSON.stringify(next.body ?? ''),
            headers: {get: name => next.headers?.[name] ?? null}
        };
    };

    return {impl, calls};
}

function search(artists) {
    return {body: {artists}};
}

test('an exact name match with tags returns the top tags by votes and needs only one request', async () => {
    const redis = fakeRedis();
    const {impl, calls} = fakeFetch([search([
        {
            id: 'a1', name: 'Daft Punk', score: 100, tags: [
                {name: 'house', count: 3},
                {name: 'electronic', count: 9},
                {name: 'french', count: 1},
                {name: 'disco', count: 0}
            ]
        }
    ])]);
    const lookup = createGenreLookup({
        redis, fetchImpl: impl, sleep: async () => {
        }
    });

    assert.deepEqual(await lookup('Daft Punk'), ['electronic', 'house', 'french']);
    assert.equal(calls.length, 1);
    assert.match(calls[0].options.headers['User-Agent'], /^Recapped\/\d/);
});

test('when the search result has no tags field a second lookup by id fills them in', async () => {
    const redis = fakeRedis();
    const {impl, calls} = fakeFetch([
        search([{id: 'a1', name: 'Tame Impala', score: 100}]),
        {body: {tags: [{name: 'psychedelic rock', count: 5}]}}
    ]);
    const lookup = createGenreLookup({
        redis, fetchImpl: impl, sleep: async () => {
        }
    });

    assert.deepEqual(await lookup('Tame Impala'), ['psychedelic rock']);
    assert.equal(calls.length, 2);
    assert.match(calls[1].url, /\/artist\/a1\?inc=tags/);
    assert.equal(redis.evals.filter(call => call.script === SLOT_SCRIPT).length, 2);
});

test('a result is cached and the second call makes no requests', async () => {
    const redis = fakeRedis();
    const {impl, calls} = fakeFetch([search([{id: 'a1', name: 'Muse', score: 100, tags: [{name: 'rock', count: 4}]}])]);
    const lookup = createGenreLookup({
        redis, fetchImpl: impl, sleep: async () => {
        }
    });

    await lookup('Muse');
    assert.deepEqual(await lookup('  MUSE '), ['rock']);
    assert.equal(calls.length, 1);
    assert.equal(redis.sets[0].options.ex, HIT_TTL_SECONDS);
    assert.equal(redis.sets[0].key, cacheKey('muse'));
});

test('no match is cached as an empty list with the short expiry', async () => {
    const redis = fakeRedis();
    const {impl, calls} = fakeFetch([search([{id: 'x', name: 'Someone Else', score: 95}])]);
    const lookup = createGenreLookup({
        redis, fetchImpl: impl, sleep: async () => {
        }
    });

    assert.deepEqual(await lookup('Nobody Real'), []);
    assert.deepEqual(await lookup('Nobody Real'), []);
    assert.equal(calls.length, 1);
    assert.equal(redis.sets[0].options.ex, MISS_TTL_SECONDS);
});

test('a request that keeps failing is retried then surfaces as an upstream error and is not cached', async () => {
    const redis = fakeRedis();
    const {impl, calls} = fakeFetch(Array.from({length: MAX_ATTEMPTS}, () => ({
        status: 503,
        body: {error: 'rate limited'}
    })));
    const lookup = createGenreLookup({
        redis, fetchImpl: impl, sleep: async () => {
        }
    });

    await assert.rejects(() => lookup('Muse'), error => error instanceof UpstreamError && error.status === 503 && /rate limited/.test(error.message));
    assert.equal(calls.length, MAX_ATTEMPTS);
    assert.equal(redis.sets.length, 0);
});

test('a 503 pushes the shared slot forward and the retry can succeed', async () => {
    const redis = fakeRedis();
    const {impl, calls} = fakeFetch([
        {status: 503, body: {error: 'slow down'}, headers: {'retry-after': '6'}},
        search([{id: 'a1', name: 'Muse', score: 100, tags: [{name: 'rock', count: 4}]}])
    ]);
    const lookup = createGenreLookup({
        redis, fetchImpl: impl, sleep: async () => {
        }, now: () => 1000
    });

    assert.deepEqual(await lookup('Muse'), ['rock']);
    assert.equal(calls.length, 2);

    const penalty = redis.evals.find(call => call.script === PENALTY_SCRIPT);

    assert.deepEqual(penalty.args, [7000, 7000]);
});

test('without a retry-after header the penalty uses the default', async () => {
    const redis = fakeRedis();
    const {impl} = fakeFetch([
        {status: 503, body: {}},
        search([])
    ]);
    const lookup = createGenreLookup({
        redis, fetchImpl: impl, sleep: async () => {
        }, now: () => 1000
    });

    await lookup('Muse');

    const penalty = redis.evals.find(call => call.script === PENALTY_SCRIPT);

    assert.deepEqual(penalty.args, [1000 + PENALTY_MS, PENALTY_MS + 1000]);
});

test('a network failure is retried and then reported as an upstream error', async () => {
    const redis = fakeRedis();
    const {impl, calls} = fakeFetch(Array.from({length: MAX_ATTEMPTS}, () => new Error('socket hang up')));
    const lookup = createGenreLookup({
        redis, fetchImpl: impl, sleep: async () => {
        }
    });

    await assert.rejects(() => lookup('Muse'), UpstreamError);
    assert.equal(calls.length, MAX_ATTEMPTS);
    assert.equal(redis.sets.length, 0);
});

test('a client error is not retried', async () => {
    const redis = fakeRedis();
    const {impl, calls} = fakeFetch([{status: 400, body: {error: 'bad query'}}]);
    const lookup = createGenreLookup({
        redis, fetchImpl: impl, sleep: async () => {
        }
    });

    await assert.rejects(() => lookup('Muse'), error => error.status === 400);
    assert.equal(calls.length, 1);
});

test('the throttle sleeps for the wait the slot script returns', async () => {
    const redis = fakeRedis({wait: 2200});
    const slept = [];
    const {impl} = fakeFetch([search([])]);
    const lookup = createGenreLookup({
        redis,
        fetchImpl: impl,
        sleep: async ms => {
            slept.push(ms);
        },
        now: () => 1000
    });

    await lookup('Muse');
    assert.deepEqual(slept, [2200]);
    assert.deepEqual(redis.evals[0].args, [1000, GAP_MS, MAX_WAIT_MS]);
});

test('a full queue throws busy and makes no request', async () => {
    const redis = fakeRedis({wait: -1});
    const {impl, calls} = fakeFetch([]);
    const lookup = createGenreLookup({
        redis, fetchImpl: impl, sleep: async () => {
        }
    });

    await assert.rejects(() => lookup('Muse'), BusyError);
    assert.equal(calls.length, 0);
    assert.equal(redis.sets.length, 0);
});

test('pickArtist prefers an exact name, ignores low scores and only trusts a perfect score otherwise', () => {
    const results = [
        {id: '1', name: 'Tyler, The Creator Tribute', score: 100},
        {id: '2', name: 'Tyler, the Creator', score: 92},
        {id: '3', name: 'Tyler', score: 50}
    ];

    assert.equal(pickArtist(results, 'Tyler, The Creator').id, '2');
    assert.equal(pickArtist([{id: '9', name: 'Other', score: 99}], 'Wanted'), null);
    assert.equal(pickArtist([{id: '9', name: 'Other', score: 100}], 'Wanted').id, '9');
    assert.equal(pickArtist(undefined, 'Wanted'), null);
});

test('extractTags tolerates junk and keeps at most five positive tags', () => {
    const tags = [1, 2, 3, 4, 5, 6, 7].map(n => ({name: `Tag ${n}`, count: n}));

    assert.deepEqual(extractTags(tags), ['tag 7', 'tag 6', 'tag 5', 'tag 4', 'tag 3']);
    assert.deepEqual(extractTags(undefined), []);
    assert.deepEqual(extractTags([null, {name: 5, count: 3}, {name: 'x', count: -2}]), []);
});

test('searchUrl escapes quotes and backslashes inside the phrase', () => {
    const url = new URL(searchUrl('Say "Hi" \\ Bye'));

    assert.equal(url.searchParams.get('query'), 'artist:"Say \\"Hi\\" \\\\ Bye"');
    assert.equal(url.searchParams.get('fmt'), 'json');
});