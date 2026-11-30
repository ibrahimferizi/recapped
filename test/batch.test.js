import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBatchRunner} from '../lib/batch.js';
import {createAccessStore} from '../lib/accessStore.js';
import {DashError} from '../lib/spotifyDash.js';
import {emailKey} from '../lib/queue.js';

const OWNER = 'owner@example.com';
const ALERT = 'alerts@example.com';
const DAY_ONE = '2026-11-27T23:10:00Z';
const DAY_TWO = '2026-11-28T23:30:00Z';

function fakeRedis() {
    const values = new Map();
    const hashes = new Map();

    function hash(key) {
        if (!hashes.has(key)) {
            hashes.set(key, new Map());
        }

        return hashes.get(key);
    }

    return {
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

function fakeDashboard({users = [], limit = 5} = {}) {
    const list = [{id: 'id-owner', name: 'Owner', email: OWNER}, ...users];
    const state = {
        sessions: 0,
        failAdd: new Set(),
        failRemove: new Set(),
        sessionError: null,
        listCalls: 0,
        rateLimitAfter: null
    };
    let next = 0;

    const api = {
        async list() {
            state.listCalls += 1;

            return list.map(user => ({...user}));
        },

        async apply({remove = [], add = []}) {
            const removed = [];
            const added = [];
            const created = [];
            const deferred = [];
            const failed = [];
            let limited = false;

            for (const user of remove) {
                const key = emailKey(user.email);
                const index = list.findIndex(entry => emailKey(entry.email) === key);

                if (key === OWNER) {
                    failed.push({email: user.email, op: 'remove', code: 'PROTECTED'});
                } else if (state.failRemove.has(key)) {
                    failed.push({
                        email: user.email,
                        op: 'remove',
                        code: 'HTTP',
                        status: 500,
                        detail: '{"error":"boom"}'
                    });
                } else {
                    if (index !== -1) {
                        list.splice(index, 1);
                    }

                    removed.push(user.email);
                }
            }

            for (const user of add) {
                const key = emailKey(user.email);

                if (list.some(entry => emailKey(entry.email) === key)) {
                    added.push(user.email);
                } else if (limited || (state.rateLimitAfter !== null && created.length >= state.rateLimitAfter)) {
                    limited = true;
                    deferred.push(user.email);
                } else if (state.failAdd.has(key)) {
                    failed.push({email: user.email, op: 'add', code: 'HTTP', status: 500});
                } else if (list.length >= limit) {
                    failed.push({email: user.email, op: 'add', code: 'NO_ROOM'});
                } else {
                    list.push({id: `id-${++next}`, name: user.name, email: user.email});
                    created.push(user.email);
                    added.push(user.email);
                }
            }

            return {removed, added, created, deferred, failed, after: await api.list()};
        }
    };

    return {
        list,
        state,

        async withSession(task) {
            state.sessions += 1;

            if (state.sessionError) {
                throw state.sessionError;
            }

            return task(api);
        }
    };
}

function setup({dashboardUsers = [], protectedEmails = [OWNER], alertEmail = ALERT} = {}) {
    const clock = {ms: Date.parse(DAY_ONE)};
    const redis = fakeRedis();
    const store = createAccessStore({redis, now: () => clock.ms, randomToken: () => 'token'});
    const dash = fakeDashboard({users: dashboardUsers});
    const mails = [];
    const logs = [];
    const mailState = {failFor: new Set()};
    const mailer = {
        async send(mail) {
            if (mailState.failFor.has(mail.to)) {
                const error = new Error('send failed');

                error.code = 'SEND_FAILED';

                throw error;
            }

            mails.push(mail);
        }
    };
    const runner = createBatchRunner({
        store,
        dash,
        mailer,
        protectedEmails,
        alertEmail,
        now: () => new Date(clock.ms),
        log: line => logs.push(line)
    });

    async function joinAll(names) {
        for (const name of names) {
            clock.ms += 1000;
            await store.join({email: `${name}@example.com`, name});
        }
    }

    const emailsOf = () => dash.list.map(user => user.email);
    const mailsTo = address => mails.filter(mail => mail.to === address);

    return {clock, store, dash, mails, logs, mailState, runner, joinAll, emailsOf, mailsTo};
}

test('the first day fills the free slots in order and welcomes only those people', async () => {
    const {store, mails, runner, joinAll, emailsOf} = setup();

    await joinAll(['a', 'b', 'c', 'd', 'e', 'f']);

    const summary = await runner.run();

    assert.deepEqual(emailsOf(), [OWNER, 'a@example.com', 'b@example.com', 'c@example.com', 'd@example.com']);
    assert.equal(summary.added, 4);
    assert.equal(summary.waiting, 2);
    assert.equal(summary.alerted, false);
    assert.deepEqual(mails.map(mail => mail.to), ['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com']);
    assert.equal((await store.snapshot()).active.length, 4);
});

test('the welcome email names the deadline, the app and the matching email rule', async () => {
    const {mails, runner, joinAll} = setup();

    await joinAll(['a']);
    await runner.run();

    const [mail] = mails;

    assert.match(mail.subject, /You are in/);
    assert.match(mail.text, /guaranteed until .*23:59/);
    assert.match(mail.text, /https:\/\/recapped-music\.vercel\.app/);
    assert.match(mail.text, /a@example\.com/);
    assert.match(mail.text, /otherwise it will not work/);
});

test('the next day only as many people come off as the queue needs, and the owner stays', async () => {
    const {clock, mails, runner, joinAll, emailsOf} = setup();

    await joinAll(['a', 'b', 'c', 'd', 'e', 'f']);
    await runner.run();
    clock.ms = Date.parse(DAY_TWO);

    const summary = await runner.run();

    assert.deepEqual(emailsOf(), [OWNER, 'c@example.com', 'd@example.com', 'e@example.com', 'f@example.com']);
    assert.equal(summary.removed, 2);
    assert.equal(summary.added, 2);
    assert.equal(summary.waiting, 0);
    assert.equal(mails.length, 6);
});

test('with nobody waiting yesterday\'s people keep their access', async () => {
    const {clock, mails, runner, joinAll, emailsOf} = setup();

    await joinAll(['a', 'b']);
    await runner.run();
    clock.ms = Date.parse(DAY_TWO);

    const summary = await runner.run();

    assert.deepEqual(emailsOf(), [OWNER, 'a@example.com', 'b@example.com']);
    assert.equal(summary.removed, 0);
    assert.equal(summary.alerted, false);
    assert.equal(mails.length, 2);
});

test('someone past their day who was removed by hand is marked finished, not reported missing', async () => {
    const {clock, dash, store, runner, joinAll} = setup();

    await joinAll(['a']);
    await runner.run();
    dash.list.splice(dash.list.findIndex(user => user.email === 'a@example.com'), 1);
    clock.ms = Date.parse(DAY_TWO);

    const summary = await runner.run();

    assert.equal(summary.missing, 0);
    assert.equal(summary.alerted, false);
    assert.deepEqual((await store.snapshot()).active, []);
});

test('a quiet day still opens a dashboard session and sends nothing', async () => {
    const {dash, mails, runner} = setup();
    const summary = await runner.run();

    assert.equal(dash.state.sessions, 1);
    assert.equal(mails.length, 0);
    assert.deepEqual({
        removed: summary.removed,
        added: summary.added,
        failed: summary.failed,
        alerted: summary.alerted
    }, {removed: 0, added: 0, failed: 0, alerted: false});
});

test('running twice on the same day changes nothing the second time', async () => {
    const {dash, mails, runner, joinAll, emailsOf} = setup();

    await joinAll(['a', 'b']);
    await runner.run();

    const before = emailsOf();
    const second = await runner.run();

    assert.deepEqual(emailsOf(), before);
    assert.equal(second.added, 0);
    assert.equal(second.removed, 0);
    assert.equal(mails.length, 2);
    assert.equal(dash.state.sessions, 2);
});

test('a failed add leaves that person queued, welcomes the others and alerts the owner', async () => {
    const {store, dash, mailsTo, runner, joinAll} = setup();

    dash.state.failAdd.add('b@example.com');
    await joinAll(['a', 'b', 'c']);

    const summary = await runner.run();
    const snapshot = await store.snapshot();

    assert.deepEqual(snapshot.active.map(person => person.name), ['a', 'c']);
    assert.deepEqual(snapshot.queue.map(person => person.name), ['b']);
    assert.equal(summary.failed, 1);
    assert.equal(summary.alerted, true);
    assert.equal(mailsTo('b@example.com').length, 0);
    assert.match(mailsTo(ALERT)[0].text, /add b@example\.com \(HTTP 500\)/);
});

test('a failed removal is retried at the next run', async () => {
    const {clock, dash, store, runner, joinAll, emailsOf} = setup();

    store.capacity = async () => 1;
    await joinAll(['a', 'b']);
    await runner.run();
    clock.ms = Date.parse(DAY_TWO);
    dash.state.failRemove.add('a@example.com');

    const first = await runner.run();

    assert.equal(first.failed, 1);
    assert.ok(emailsOf().includes('a@example.com'));

    dash.state.failRemove.clear();

    const second = await runner.run();

    assert.equal(second.failed, 0);
    assert.deepEqual(emailsOf(), [OWNER, 'b@example.com']);
});

test('a stranger on the dashboard is reported and never removed', async () => {
    const {mailsTo, runner, emailsOf} = setup({
        dashboardUsers: [{
            id: 'id-x',
            name: 'Stranger',
            email: 'stranger@example.com'
        }]
    });
    const summary = await runner.run();

    assert.equal(summary.unexpected, 1);
    assert.ok(emailsOf().includes('stranger@example.com'));
    assert.match(mailsTo(ALERT)[0].text, /stranger@example\.com/);
});

test('someone removed by hand during their day is put back without another welcome email', async () => {
    const {dash, mails, runner, joinAll, emailsOf} = setup();

    await joinAll(['a', 'b']);
    await runner.run();
    dash.list.splice(dash.list.findIndex(user => user.email === 'a@example.com'), 1);

    const summary = await runner.run();

    assert.ok(emailsOf().includes('a@example.com'));
    assert.equal(summary.missing, 0);
    assert.equal(mails.filter(mail => mail.to === 'a@example.com').length, 1);
});

test('a lower capacity admits fewer people', async () => {
    const {runner, joinAll, emailsOf, store} = setup();

    await joinAll(['a', 'b', 'c', 'd']);

    const original = store.capacity;

    store.capacity = async () => 3;

    const summary = await runner.run();

    store.capacity = original;
    assert.equal(summary.added, 3);
    assert.equal(summary.waiting, 1);
    assert.equal(emailsOf().length, 4);
});

test('a welcome email that fails is counted and reported but the person keeps their access', async () => {
    const {store, mailState, mailsTo, runner, joinAll} = setup();

    mailState.failFor.add('b@example.com');
    await joinAll(['a', 'b']);

    const summary = await runner.run();

    assert.equal(summary.mailed, 1);
    assert.equal(summary.mailFailed, 1);
    assert.equal((await store.snapshot()).active.length, 2);
    assert.match(mailsTo(ALERT)[0].text, /b@example\.com \(SEND_FAILED\)/);
});

test('an expired dashboard login alerts the owner with the fix and rethrows', async () => {
    const {dash, mailsTo, runner} = setup();

    dash.state.sessionError = new DashError('INVALID_GRANT', 'Spotify refused the stored refresh token');

    await assert.rejects(runner.run(), error => error.code === 'INVALID_GRANT');
    assert.match(mailsTo(ALERT)[0].text, /INVALID_GRANT/);
    assert.match(mailsTo(ALERT)[0].text, /private window/);
});

test('a run that finds the dashboard busy is skipped quietly', async () => {
    const {dash, mails, runner} = setup();

    dash.state.sessionError = new DashError('LOCKED', 'Another dashboard run is in progress');

    assert.deepEqual(await runner.run(), {skipped: true});
    assert.equal(mails.length, 0);
});

test('without protected emails nothing is touched and the owner is told', async () => {
    const {dash, mailsTo, runner} = setup({protectedEmails: []});

    await assert.rejects(runner.run(), error => error.code === 'CONFIG');
    assert.equal(dash.state.sessions, 0);
    assert.match(mailsTo(ALERT)[0].text, /ACCESS_PROTECTED_EMAILS/);
});

test('a failing alert does not hide the original error', async () => {
    const {dash, mailState, runner} = setup();

    mailState.failFor.add(ALERT);
    dash.state.sessionError = new DashError('NETWORK', 'The request to Spotify failed or timed out');

    await assert.rejects(runner.run(), error => error.code === 'NETWORK');
});

test('old finished records are purged', async () => {
    const {clock, store, runner, joinAll} = setup();

    await joinAll(['old']);
    await store.settle({today: '2026-10-01', added: ['old@example.com']});
    await store.settle({today: '2026-10-02', removed: ['old@example.com']});

    clock.ms = Date.parse(DAY_ONE);

    const summary = await runner.run();

    assert.equal(summary.purged, 1);
});

test('logs never contain email addresses', async () => {
    const {logs, dash, runner, joinAll} = setup();

    dash.state.failAdd.add('b@example.com');
    await joinAll(['a', 'b']);
    await runner.run();

    assert.ok(logs.length > 0);
    assert.ok(logs.every(line => !line.includes('@')));
});

test('every finished run leaves a record with the time and counts but no emails', async () => {
    const {store, runner, joinAll} = setup();

    await joinAll(['a', 'b']);
    await runner.run();

    const record = await store.lastRun();

    assert.equal(record.ok, true);
    assert.equal(record.added, 2);
    assert.equal(record.today, '2026-11-28');
    assert.ok(record.at);
    assert.ok(!JSON.stringify(record).includes('@'));
});

test('a quiet day is recorded too, so the schedule can be seen working', async () => {
    const {store, runner} = setup();

    await runner.run();

    assert.deepEqual({ok: (await store.lastRun()).ok, added: (await store.lastRun()).added}, {ok: true, added: 0});
});

test('a failed run is recorded with its error code', async () => {
    const {store, dash, runner} = setup();

    dash.state.sessionError = new DashError('INVALID_GRANT', 'Spotify refused the stored refresh token');

    await assert.rejects(runner.run());

    const record = await store.lastRun();

    assert.equal(record.ok, false);
    assert.equal(record.error, 'INVALID_GRANT');
    assert.ok(!JSON.stringify(record).includes('@'));
});

test('a skipped run does not overwrite the record of the run that is in progress', async () => {
    const {store, dash, runner} = setup();

    await runner.run();

    const before = await store.lastRun();

    dash.state.sessionError = new DashError('LOCKED', 'Another dashboard run is in progress');
    await runner.run();

    assert.deepEqual(await store.lastRun(), before);
});

test('a failure to save the record never fails the batch', async () => {
    const {store, logs, runner, joinAll} = setup();

    store.recordRun = async () => {
        throw new Error('redis down');
    };

    await joinAll(['a']);

    const summary = await runner.run();

    assert.equal(summary.added, 1);
    assert.ok(logs.some(line => line.includes('batch_record_failed')));
});

test('the alert for a failed removal includes what the dashboard answered', async () => {
    const {clock, dash, store, mailsTo, runner, joinAll} = setup();

    store.capacity = async () => 1;
    await joinAll(['a', 'b']);
    await runner.run();
    clock.ms = Date.parse(DAY_TWO);
    dash.state.failRemove.add('a@example.com');

    await runner.run();

    assert.match(mailsTo(ALERT)[0].text, /remove a@example\.com \(HTTP 500: \{"error":"boom"\}\)/);
});

test('the add budget caps how many people are let in and the rest wait', async () => {
    const {store, mails, runner, joinAll, emailsOf} = setup();

    await store.recordAdds(3);
    await joinAll(['a', 'b', 'c', 'd']);

    const summary = await runner.run();

    assert.equal(summary.budget, 2);
    assert.equal(summary.added, 2);
    assert.equal(summary.waiting, 2);
    assert.equal(summary.alerted, false);
    assert.deepEqual(emailsOf(), [OWNER, 'a@example.com', 'b@example.com']);
    assert.deepEqual(mails.map(mail => mail.to), ['a@example.com', 'b@example.com']);
});

test('real adds are counted, so a second batch less than a day later is limited', async () => {
    const {clock, store, runner, joinAll, emailsOf} = setup();

    await joinAll(['a', 'b', 'c', 'd']);
    await runner.run();

    assert.equal(await store.addBudget(), 1);

    clock.ms = Date.parse('2026-11-28T23:05:00Z');
    await joinAll(['e', 'f', 'g']);

    const second = await runner.run();

    assert.equal(second.budget, 1);
    assert.equal(second.added, 1);
    assert.equal(second.waiting, 2);
    assert.equal(emailsOf().length, 5);
});

test('the budget comes back once a day has passed', async () => {
    const {clock, store, runner, joinAll} = setup();

    await joinAll(['a', 'b', 'c', 'd']);
    await runner.run();
    clock.ms += 24 * 3600000 + 6 * 60000;

    assert.equal(await store.addBudget(), 5);
});

test('removals only happen as far as the budget lets new people in', async () => {
    const {clock, store, runner, joinAll, emailsOf} = setup();

    await joinAll(['a', 'b', 'c', 'd']);
    await runner.run();
    clock.ms = Date.parse('2026-11-28T23:05:00Z');
    await joinAll(['e', 'f', 'g']);

    await runner.run();

    assert.deepEqual(emailsOf(), [OWNER, 'b@example.com', 'c@example.com', 'd@example.com', 'e@example.com']);
    assert.equal((await store.snapshot()).queue.length, 2);
});

test('a rate-limit answer from the dashboard defers people quietly and they are admitted next time', async () => {
    const {clock, dash, mails, mailsTo, runner, joinAll, emailsOf} = setup();

    dash.state.rateLimitAfter = 1;
    await joinAll(['a', 'b', 'c']);

    const first = await runner.run();

    assert.equal(first.added, 1);
    assert.equal(first.deferred, 2);
    assert.equal(first.failed, 0);
    assert.equal(first.alerted, false);
    assert.equal(mailsTo(ALERT).length, 0);
    assert.equal(mails.length, 1);
    assert.deepEqual(emailsOf(), [OWNER, 'a@example.com']);

    dash.state.rateLimitAfter = null;
    clock.ms += 25 * 3600000;

    const second = await runner.run();

    assert.equal(second.added, 2);
    assert.equal(second.deferred, 0);
    assert.deepEqual(emailsOf(), [OWNER, 'a@example.com', 'b@example.com', 'c@example.com']);
});

test('a failure to save the add count never fails the batch', async () => {
    const {store, logs, runner, joinAll} = setup();

    store.recordAdds = async () => {
        throw new Error('redis down');
    };

    await joinAll(['a']);

    const summary = await runner.run();

    assert.equal(summary.added, 1);
    assert.ok(logs.some(line => line.includes('batch_adds_record_failed')));
});