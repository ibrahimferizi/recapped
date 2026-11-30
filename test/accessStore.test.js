import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAccessStore} from '../lib/accessStore.js';
import {planBatch} from '../lib/queue.js';

function fakeRedis() {
    const hashes = new Map();
    const values = new Map();

    function hash(key) {
        if (!hashes.has(key)) {
            hashes.set(key, new Map());
        }

        return hashes.get(key);
    }

    return {
        hashes,
        values,

        async get(key) {
            return values.has(key) ? values.get(key) : null;
        },

        async set(key, value) {
            values.set(key, value);

            return 'OK';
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

function setup(options = {}) {
    const clock = {ms: Date.parse('2026-11-28T11:00:00Z')};
    const redis = fakeRedis();
    let counter = 0;
    const store = createAccessStore({
        redis,
        now: () => clock.ms,
        randomToken: () => `token-${++counter}`,
        ...options
    });

    return {clock, redis, store};
}

async function joinAll(store, clock, names) {
    for (const name of names) {
        clock.ms += 1000;
        await store.join({email: `${name}@example.com`, name});
    }
}

test('joining puts a new person at the back with an estimate and a token', async () => {
    const {store} = setup();
    const result = await store.join({email: 'Ana@Example.com', name: ' Ana '});

    assert.deepEqual(result, {state: 'queued', position: 1, day: '2026-11-29', token: 'token-1'});
});

test('the token is stored only as a hash', async () => {
    const {redis, store} = setup();

    await store.join({email: 'ana@example.com', name: 'Ana'});

    const stored = JSON.stringify([...redis.hashes.get('recapped:access:people').values()]);

    assert.ok(!stored.includes('token-1'));
});

test('positions follow the order of joining', async () => {
    const {clock, store} = setup();

    await joinAll(store, clock, ['a', 'b', 'c']);

    assert.equal((await store.status({email: 'c@example.com', token: 'token-3'})).position, 3);
    assert.equal((await store.status({email: 'a@example.com', token: 'token-1'})).position, 1);
});

test('the estimated day follows the capacity setting', async () => {
    const {clock, redis, store} = setup();

    redis.values.set('recapped:access:capacity', '2');
    await joinAll(store, clock, ['a', 'b', 'c']);

    assert.equal((await store.status({email: 'a@example.com', token: 'token-1'})).day, '2026-11-29');
    assert.equal((await store.status({email: 'c@example.com', token: 'token-3'})).day, '2026-11-30');
});

test('capacity defaults to four and can only be lowered', async () => {
    const {redis, store} = setup();

    assert.equal(await store.capacity(), 4);

    for (const [raw, expected] of [['3', 3], [3, 3], ['0', 0], ['9', 4], ['-1', 4], ['abc', 4], ['2.5', 4]]) {
        redis.values.set('recapped:access:capacity', raw);
        assert.equal(await store.capacity(), expected);
    }
});

test('joining twice keeps the place, adds no duplicate and replaces the token', async () => {
    const {clock, store} = setup();

    await joinAll(store, clock, ['a', 'b']);

    const again = await store.join({email: ' A@Example.com ', name: 'other'});

    assert.equal(again.state, 'queued');
    assert.equal(again.position, 1);
    assert.equal((await store.snapshot()).queue.length, 2);
    assert.equal(await store.status({email: 'a@example.com', token: 'token-1'}), null);
    assert.equal((await store.status({email: 'a@example.com', token: again.token})).position, 1);
});

test('a wrong token or an unknown email gets nothing', async () => {
    const {store} = setup();

    await store.join({email: 'a@example.com', name: 'a'});

    assert.equal(await store.status({email: 'a@example.com', token: 'nope'}), null);
    assert.equal(await store.status({email: 'a@example.com', token: undefined}), null);
    assert.equal(await store.status({email: 'zzz@example.com', token: 'token-1'}), null);
});

test('a name is trimmed, shortened and defaults to the email prefix', async () => {
    const {store} = setup();

    await store.join({email: 'long@example.com', name: 'x'.repeat(100)});
    await store.join({email: 'blank@example.com', name: '   '});

    const {queue} = await store.snapshot();

    assert.equal(queue.find(person => person.email === 'long@example.com').name.length, 60);
    assert.equal(queue.find(person => person.email === 'blank@example.com').name, 'blank');
});

test('a batch moves people from the queue to active and the rest keep their place', async () => {
    const {clock, store} = setup();

    await joinAll(store, clock, ['a', 'b', 'c', 'd', 'e', 'f']);

    const plan = planBatch({now: new Date(clock.ms), capacity: await store.capacity(), ...await store.snapshot()});

    await store.settle({
        today: plan.today,
        removed: plan.remove.map(user => user.email),
        added: plan.add.map(user => user.email)
    });

    const after = await store.snapshot();

    assert.deepEqual(after.active.map(person => person.name), ['a', 'b', 'c', 'd']);
    assert.ok(after.active.every(person => person.startDay === '2026-11-28'));
    assert.deepEqual(after.queue.map(person => person.name), ['e', 'f']);
    assert.equal((await store.status({email: 'e@example.com', token: 'token-5'})).position, 1);
    assert.deepEqual(await store.status({email: 'a@example.com', token: 'token-1'}), {
        state: 'active',
        startDay: '2026-11-28'
    });
});

test('someone who is active is told so instead of being queued again', async () => {
    const {clock, store} = setup();

    await joinAll(store, clock, ['a']);
    await store.settle({today: '2026-11-28', added: ['a@example.com']});

    const again = await store.join({email: 'a@example.com', name: 'a'});

    assert.equal(again.state, 'active');
    assert.equal(again.startDay, '2026-11-28');
    assert.equal((await store.snapshot()).queue.length, 0);
});

test('after their day ends a person can join again and goes to the back', async () => {
    const {clock, store} = setup();

    await joinAll(store, clock, ['a', 'b']);
    await store.settle({today: '2026-11-28', added: ['a@example.com']});
    await store.settle({today: '2026-11-29', removed: ['a@example.com']});

    clock.ms += 60000;

    const again = await store.join({email: 'a@example.com', name: 'a'});

    assert.equal(again.state, 'queued');
    assert.equal(again.position, 2);
});

test('settling ignores unknown people and does not touch failed ones', async () => {
    const {clock, store} = setup();

    await joinAll(store, clock, ['a', 'b']);
    await store.settle({
        today: '2026-11-28',
        added: ['a@example.com', 'ghost@example.com'],
        removed: ['b@example.com']
    });

    const after = await store.snapshot();

    assert.deepEqual(after.active.map(person => person.name), ['a']);
    assert.deepEqual(after.queue.map(person => person.name), ['b']);
});

test('purge deletes only people whose day ended more than thirty days ago', async () => {
    const {clock, store} = setup();

    await joinAll(store, clock, ['old', 'recent', 'live', 'waiting']);
    await store.settle({today: '2026-10-01', added: ['old@example.com', 'recent@example.com', 'live@example.com']});
    await store.settle({today: '2026-10-02', removed: ['old@example.com']});
    await store.settle({today: '2026-11-20', removed: ['recent@example.com']});

    const purged = await store.purge({today: '2026-11-28'});
    const after = await store.snapshot();

    assert.deepEqual(purged, ['old@example.com']);
    assert.deepEqual(after.active.map(person => person.name), ['live']);
    assert.deepEqual(after.queue.map(person => person.name), ['waiting']);
    assert.equal(await store.status({email: 'old@example.com', token: 'token-1'}), null);
    assert.deepEqual(await store.status({email: 'recent@example.com', token: 'token-2'}), {
        state: 'ended',
        endedDay: '2026-11-20'
    });
});

test('a run record keeps the time and counts, and a newer one replaces it', async () => {
    const {clock, store} = setup();

    assert.equal(await store.lastRun(), null);

    await store.recordRun({ok: true, added: 2, removed: 1});
    assert.deepEqual(await store.lastRun(), {at: '2026-11-28T11:00:00.000Z', ok: true, added: 2, removed: 1});

    clock.ms += 86400000;
    await store.recordRun({ok: false, error: 'INVALID_GRANT'});
    assert.deepEqual(await store.lastRun(), {at: '2026-11-29T11:00:00.000Z', ok: false, error: 'INVALID_GRANT'});
});

test('the add budget starts full and shrinks with each recorded add', async () => {
    const {store} = setup();

    assert.equal(await store.addBudget(), 5);

    await store.recordAdds(3);
    assert.equal(await store.addBudget(), 2);

    await store.recordAdds(0);
    assert.equal(await store.addBudget(), 2);

    await store.recordAdds(4);
    assert.equal(await store.addBudget(), 0);
});

test('adds stop counting after the 24 hour window and a short margin', async () => {
    const {clock, store} = setup();

    await store.recordAdds(2);
    clock.ms += 12 * 3600000;
    await store.recordAdds(2);

    assert.equal(await store.addBudget(), 1);

    clock.ms += 12 * 3600000 + 2 * 60000;
    assert.equal(await store.addBudget(), 1);

    clock.ms += 5 * 60000;
    assert.equal(await store.addBudget(), 3);

    clock.ms += 12 * 3600000;
    assert.equal(await store.addBudget(), 5);
});

test('damaged add history is ignored instead of breaking the budget', async () => {
    const {redis, store} = setup();

    redis.values.set('recapped:access:adds', '{"not":"a list"}');
    assert.equal(await store.addBudget(), 5);

    redis.values.set('recapped:access:adds', JSON.stringify([Date.parse('2026-11-28T11:00:00Z'), 'x', null]));
    assert.equal(await store.addBudget(), 4);
});