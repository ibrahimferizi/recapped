import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MailError, buildMessage, createMailer} from '../lib/mail.js';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const SENDER = 'recapped.noreply@gmail.com';

function respond(status, body) {
    return {
        ok: status < 400,
        status,
        json: async () => body
    };
}

function fakeGoogle({failAuth = false, rejectFirstToken = false, sendStatus = 200} = {}) {
    const state = {issued: 0, valid: new Set(), calls: [], sent: [], signals: []};

    async function fetch(url, options = {}) {
        state.calls.push(url);
        state.signals.push(options.signal);

        if (url === TOKEN_URL) {
            if (failAuth) {
                return respond(400, {error: 'invalid_grant'});
            }

            state.issued += 1;

            if (!(rejectFirstToken && state.issued === 1)) {
                state.valid.add(`at${state.issued}`);
            }

            return respond(200, {access_token: `at${state.issued}`, expires_in: 3600});
        }

        if (url === SEND_URL) {
            if (!state.valid.has(String(options.headers.Authorization).replace('Bearer ', ''))) {
                return respond(401, {error: {code: 401}});
            }

            if (sendStatus >= 400) {
                return respond(sendStatus, {error: {message: 'boom'}});
            }

            state.sent.push(JSON.parse(options.body).raw);

            return respond(200, {id: `m${state.sent.length}`});
        }

        return respond(404, {});
    }

    return {state, fetch};
}

function mailer(google, clock = {ms: 0}) {
    return createMailer({
        clientId: 'client',
        clientSecret: 'secret',
        refreshToken: 'refresh',
        sender: SENDER,
        fetchImpl: google.fetch,
        now: () => clock.ms
    });
}

function parse(raw) {
    const text = Buffer.from(raw, 'base64url').toString('utf8');
    const [head, body = ''] = text.split('\r\n\r\n');
    const headers = Object.fromEntries(head.split('\r\n').map(line => {
        const index = line.indexOf(': ');

        return [line.slice(0, index), line.slice(index + 2)];
    }));

    return {headers, body: Buffer.from(body.replaceAll('\r\n', ''), 'base64').toString('utf8')};
}

function decodeWord(value) {
    const match = value.match(/^=\?UTF-8\?B\?(.+)\?=$/);

    return match ? Buffer.from(match[1], 'base64').toString('utf8') : value;
}

async function rejectsWith(promise, code) {
    await assert.rejects(promise, error => error instanceof MailError && error.code === code);
}

test('a plain text message has the expected headers and body', () => {
    const message = buildMessage({
        from: SENDER,
        fromName: 'Recapped',
        to: 'friend@example.com',
        subject: 'Your code',
        text: 'Your code is 123456'
    });
    const parsed = parse(Buffer.from(message).toString('base64url'));

    assert.equal(parsed.headers.From, `Recapped <${SENDER}>`);
    assert.equal(parsed.headers.To, 'friend@example.com');
    assert.equal(parsed.headers.Subject, 'Your code');
    assert.equal(parsed.headers['Content-Type'], 'text/plain; charset="UTF-8"');
    assert.equal(parsed.body, 'Your code is 123456');
});

test('non-ASCII subjects and bodies survive', () => {
    const message = buildMessage({
        from: SENDER,
        fromName: 'Recapped',
        to: 'a@example.com',
        subject: 'Твојот код',
        text: 'Здраво, кодот е 123456'
    });
    const parsed = parse(Buffer.from(message).toString('base64url'));

    assert.equal(decodeWord(parsed.headers.Subject), 'Твојот код');
    assert.equal(parsed.body, 'Здраво, кодот е 123456');
});

test('long bodies are wrapped at 76 characters', () => {
    const message = buildMessage({from: SENDER, to: 'a@example.com', subject: 's', text: 'x'.repeat(500)});
    const lines = message.split('\r\n\r\n')[1].split('\r\n');

    assert.ok(lines.length > 1);
    assert.ok(lines.every(line => line.length <= 76));
});

test('line breaks in headers are rejected before any request', async () => {
    const google = fakeGoogle();

    await rejectsWith(mailer(google).send({
        to: 'a@example.com',
        subject: 'hi\r\nBcc: x@example.com',
        text: 't'
    }), 'BAD_HEADER');
    await rejectsWith(mailer(google).send({
        to: 'a@example.com\r\nBcc: x@example.com',
        subject: 's',
        text: 't'
    }), 'BAD_HEADER');
    assert.deepEqual(google.state.calls, []);
});

test('malformed recipients are rejected before any request', async () => {
    const google = fakeGoogle();

    for (const to of ['not-an-email', 'a@b', 'a@b.com, c@d.com', '<a@b.com>', '']) {
        await rejectsWith(mailer(google).send({to, subject: 's', text: 't'}), 'BAD_RECIPIENT');
    }

    assert.deepEqual(google.state.calls, []);
});

test('a sent message reaches Gmail with the bearer token and returns its id', async () => {
    const google = fakeGoogle();
    const result = await mailer(google).send({
        to: 'friend@example.com',
        subject: 'Your code',
        text: 'Your code is 123456'
    });

    assert.deepEqual(result, {id: 'm1'});
    assert.equal(parse(google.state.sent[0]).body, 'Your code is 123456');
});

test('the access token is reused until it expires', async () => {
    const google = fakeGoogle();
    const clock = {ms: 0};
    const sender = mailer(google, clock);
    const mail = {to: 'a@example.com', subject: 's', text: 't'};

    await sender.send(mail);
    await sender.send(mail);
    assert.equal(google.state.issued, 1);

    clock.ms += 3600 * 1000;
    await sender.send(mail);
    assert.equal(google.state.issued, 2);
});

test('a rejected token is replaced once and the send is retried', async () => {
    const google = fakeGoogle({rejectFirstToken: true});
    const result = await mailer(google).send({to: 'a@example.com', subject: 's', text: 't'});

    assert.deepEqual(result, {id: 'm1'});
    assert.equal(google.state.issued, 2);
});

test('a token that keeps being rejected is not retried forever', async () => {
    const google = fakeGoogle({sendStatus: 401});

    await assert.rejects(mailer(google).send({
        to: 'a@example.com',
        subject: 's',
        text: 't'
    }), error => error.code === 'SEND_FAILED' && error.status === 401);
    assert.equal(google.state.issued, 2);
    assert.equal(google.state.calls.filter(url => url === SEND_URL).length, 2);
});

test('a refresh token Google refuses is reported as AUTH', async () => {
    const google = fakeGoogle({failAuth: true});

    await assert.rejects(mailer(google).send({
        to: 'a@example.com',
        subject: 's',
        text: 't'
    }), error => error.code === 'AUTH' && error.reason === 'invalid_grant');
});

test('a Gmail failure carries its status and never the access token', async () => {
    const google = fakeGoogle({sendStatus: 500});

    await assert.rejects(mailer(google).send({to: 'a@example.com', subject: 's', text: 't'}), error => {
        return error.code === 'SEND_FAILED' && error.status === 500 && !error.message.includes('at1') && !JSON.stringify(error).includes('at1');
    });
});

test('a network failure is reported', async () => {
    const offline = createMailer({
        clientId: 'client',
        clientSecret: 'secret',
        refreshToken: 'refresh',
        sender: SENDER,
        fetchImpl: async () => {
            throw new TypeError('fetch failed');
        }
    });

    await rejectsWith(offline.send({to: 'a@example.com', subject: 's', text: 't'}), 'NETWORK');
});

test('every request carries a timeout signal', async () => {
    const google = fakeGoogle();

    await mailer(google).send({to: 'a@example.com', subject: 's', text: 't'});
    assert.equal(google.state.signals.length, 2);
    assert.ok(google.state.signals.every(signal => signal instanceof AbortSignal));
});