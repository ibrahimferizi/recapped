import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_CALLOUT,
    clearSaved,
    describeCallout,
    describeStatus,
    formatDay,
    interpretRequest,
    interpretStatus,
    interpretVerify,
    isValidCode,
    isValidEmail,
    normalizeCode,
    normalizeEmail,
    readSaved,
    secondsLeft,
    writeSaved
} from '../src/accessState.js';

function memoryStorage(initial = {}) {
    const data = new Map(Object.entries(initial));

    return {
        data,
        getItem: key => data.has(key) ? data.get(key) : null,
        setItem: (key, value) => data.set(key, String(value)),
        removeItem: key => data.delete(key)
    };
}

const brokenStorage = {
    getItem() {
        throw new Error('blocked');
    },
    setItem() {
        throw new Error('blocked');
    },
    removeItem() {
        throw new Error('blocked');
    }
};

test('emails are trimmed and lowercased, and bad ones are refused', () => {
    assert.equal(normalizeEmail('  Ana@Example.com '), 'ana@example.com');
    assert.equal(isValidEmail(' ana@example.com '), true);

    for (const value of ['', 'nope', 'a@b', 'a@b.com, c@d.com', '<a@b.com>', null, undefined, `${'x'.repeat(250)}@example.com`]) {
        assert.equal(isValidEmail(value), false);
    }
});

test('a pasted code may contain spaces but must be six digits', () => {
    assert.equal(normalizeCode(' 123 456 '), '123456');
    assert.equal(isValidCode('123 456'), true);

    for (const value of ['12345', '1234567', 'abcdef', '', null]) {
        assert.equal(isValidCode(value), false);
    }
});

test('saved access survives a round trip and is cleared on request', () => {
    const storage = memoryStorage();

    assert.equal(readSaved(storage), null);
    assert.equal(writeSaved(storage, {email: 'a@example.com', token: 't'}), true);
    assert.deepEqual(readSaved(storage), {email: 'a@example.com', token: 't'});
    assert.equal(clearSaved(storage), true);
    assert.equal(readSaved(storage), null);
});

test('damaged or partial saved data is ignored', () => {
    for (const raw of ['not json', '{}', '{"email":"a@example.com"}', '{"token":"t"}', '{"email":"","token":"t"}', '[]', 'null', '{"email":1,"token":2}']) {
        assert.equal(readSaved(memoryStorage({recapped_access: raw})), null);
    }
});

test('blocked storage never throws', () => {
    assert.equal(readSaved(brokenStorage), null);
    assert.equal(writeSaved(brokenStorage, {email: 'a@example.com', token: 't'}), false);
    assert.equal(clearSaved(brokenStorage), false);
});

test('a day is shown as a long date in UTC so it never shifts', () => {
    assert.match(formatDay('2026-11-30', 'en-GB'), /Monday.*30.*November/);
    assert.match(formatDay('2026-12-01', 'en-US'), /Tuesday.*December.*1/);
    assert.equal(formatDay('nonsense', 'en-GB'), '');
    assert.equal(formatDay(undefined, 'en-GB'), '');
});

test('the seconds left never go below zero and round up', () => {
    assert.equal(secondsLeft(10500, 0), 11);
    assert.equal(secondsLeft(1000, 5000), 0);
});

test('requesting a code: success, cooldown and the different kinds of failure', () => {
    assert.deepEqual(interpretRequest({status: 200, data: {ok: true, expiresInMinutes: 10}}), {kind: 'sent'});
    assert.deepEqual(interpretRequest({status: 429, data: {error: 'wait', retryAfter: 40}}), {
        kind: 'cooldown',
        seconds: 40
    });
    assert.deepEqual(interpretRequest({status: 429, data: {retryAfter: 0.2}}), {kind: 'cooldown', seconds: 1});
    assert.equal(interpretRequest({status: 429, data: {error: 'Too many requests'}}).kind, 'error');
    assert.equal(interpretRequest({status: 0}).message.includes('connection'), true);
    assert.equal(interpretRequest({
        status: 400,
        data: {error: 'Enter a valid email address'}
    }).message, 'Enter a valid email address.');
    assert.equal(interpretRequest({
        status: 503,
        data: {error: 'Too many codes were sent today, please try again tomorrow'}
    }).message, 'Too many codes were sent today, please try again tomorrow.');
    assert.equal(interpretRequest({
        status: 500,
        data: {error: 'internal details'}
    }).message, 'Something went wrong. Please try again in a moment.');
    assert.equal(interpretRequest({status: 200, data: {}}).kind, 'error');
});

test('verifying a code: joined, wrong, expired, locked and network failure', () => {
    for (const state of ['queued', 'active', 'protected']) {
        assert.equal(interpretVerify({status: 200, data: {state}}).kind, 'joined');
    }

    assert.equal(interpretVerify({status: 200, data: {state: 'weird'}}).kind, 'error');
    assert.deepEqual(interpretVerify({status: 400, data: {attemptsLeft: 4}}), {
        kind: 'wrong',
        attemptsLeft: 4,
        message: 'That code isn’t right. 4 attempts left.'
    });
    assert.equal(interpretVerify({
        status: 400,
        data: {attemptsLeft: 1}
    }).message, 'That code isn’t right. 1 attempt left.');
    assert.match(interpretVerify({status: 400, data: {attemptsLeft: 0}}).message, /ask for a new one/);
    assert.equal(interpretVerify({status: 400, data: {error: 'expired'}}).kind, 'expired');
    assert.equal(interpretVerify({status: 429, data: {}}).kind, 'locked');
    assert.equal(interpretVerify({status: 0}).kind, 'error');
});

test('checking the status: found, gone and the failures', () => {
    assert.deepEqual(interpretStatus({status: 200, data: {state: 'queued', position: 2}}), {
        kind: 'status',
        data: {state: 'queued', position: 2}
    });
    assert.deepEqual(interpretStatus({status: 404, data: {error: 'No access request found'}}), {kind: 'gone'});
    assert.equal(interpretStatus({status: 0}).kind, 'error');
    assert.match(interpretStatus({status: 429}).message, /Too many/);
    assert.equal(interpretStatus({status: 500}).kind, 'error');
    assert.equal(interpretStatus({status: 200, data: {}}).kind, 'error');
});

test('a queued person sees their email, place and expected day', () => {
    const view = describeStatus({state: 'queued', position: 3, day: '2026-11-30'}, 'a@example.com', 'en-GB');

    assert.equal(view.title, 'You’re in the queue.');
    assert.deepEqual(view.facts.map(fact => fact.label), ['Email', 'Your place', 'Expected access']);
    assert.equal(view.facts[1].value, '#3');
    assert.match(view.facts[2].value, /30.*November/);
    assert.equal(view.action, null);
    assert.ok(view.lines.some(line => line.includes('Skopje')));
    assert.ok(view.lines.some(line => line.includes('this email address')));
});

test('a queued person with no usable place still gets a sensible view', () => {
    const view = describeStatus({state: 'queued', position: 0}, '', 'en-GB');

    assert.deepEqual(view.facts, []);
    assert.equal(view.title, 'You’re in the queue.');
});

test('someone who is already in is told they can try the app right now', () => {
    const view = describeStatus({state: 'active', startDay: '2026-11-29'}, 'a@example.com', 'en-GB');

    assert.equal(view.title, 'You’re already in. You can try the app right now!');
    assert.equal(view.action, 'connect');
    assert.match(view.lines[0], /29.*November/);
    assert.match(view.lines[0], /longer/);
});

test('permanent access, ended access and unknown states each have their own view', () => {
    assert.deepEqual(describeStatus({state: 'protected'}, 'owner@example.com'), {
        title: 'You already have permanent access.',
        facts: [],
        lines: ['Just connect with Spotify.'],
        action: 'connect'
    });
    assert.equal(describeStatus({state: 'ended', endedDay: '2026-11-29'}, 'a@example.com').action, 'rejoin');
    assert.equal(describeStatus({state: 'anything else'}).action, 'rejoin');
});

test('the callout on the front page follows the saved state', () => {
    const queued = describeCallout({state: 'queued', position: 3, day: '2026-11-30'}, 'en-GB');

    assert.match(queued.text, /#3 in the queue/);
    assert.match(queued.text, /30.*November/);
    assert.equal(queued.action, 'View your place');

    assert.equal(describeCallout({state: 'queued', position: 2}).text, 'You’re #2 in the queue.');
    assert.equal(describeCallout({
        state: 'active',
        startDay: '2026-11-29'
    }).text, 'You’re in! Your access is open right now.');
    assert.match(describeCallout({state: 'protected'}).text, /permanent access/);
});

test('without a usable state the callout invites people to join the queue', () => {
    for (const data of [undefined, null, {}, {state: 'ended'}, {state: 'queued', position: 0}, {state: 'mystery'}]) {
        assert.deepEqual(describeCallout(data), DEFAULT_CALLOUT);
    }

    assert.equal(DEFAULT_CALLOUT.action, 'Join the queue');
});