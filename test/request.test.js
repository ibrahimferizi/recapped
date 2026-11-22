import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createOriginCheck, clientIp, getCookie} from '../lib/request.js';

const PROD = 'https://recapped-music.vercel.app';
const LOCAL = 'http://127.0.0.1:3000';
const req = headers => ({headers});

test('production accepts only the real origin', () => {
    const check = createOriginCheck(true);

    assert.equal(check(req({origin: PROD})), true);
    assert.equal(check(req({origin: LOCAL})), false);
});

test('development also accepts the local origin', () => {
    const check = createOriginCheck(false);

    assert.equal(check(req({origin: PROD})), true);
    assert.equal(check(req({origin: LOCAL})), true);
});

test('look-alike origins are rejected', () => {
    const check = createOriginCheck(true);

    for (const origin of [`${PROD}.evil.com`, `${PROD}:8080`, 'http://recapped-music.vercel.app', 'null', 'https://evil.com']) {
        assert.equal(check(req({origin})), false, origin);
    }
});

test('the referer is used only when there is no origin', () => {
    const check = createOriginCheck(true);

    assert.equal(check(req({referer: `${PROD}/some/page?x=1`})), true);
    assert.equal(check(req({referer: `${PROD}.evil.com/`})), false);
    assert.equal(check(req({referer: 'not a url'})), false);
    assert.equal(check(req({origin: 'https://evil.com', referer: `${PROD}/`})), false);
});

test('requests with neither origin nor referer are rejected', () => {
    assert.equal(createOriginCheck(true)(req({})), false);
});

test('clientIp takes the first forwarded address', () => {
    assert.equal(clientIp(req({'x-forwarded-for': '1.2.3.4, 5.6.7.8'})), '1.2.3.4');
    assert.equal(clientIp(req({'x-forwarded-for': ' 9.9.9.9 '})), '9.9.9.9');
    assert.equal(clientIp(req({})), 'unknown');
});

test('getCookie finds a cookie among several', () => {
    const request = req({cookie: 'a=1; session_id=abc%20def; b=2'});

    assert.equal(getCookie(request, 'session_id'), 'abc def');
    assert.equal(getCookie(request, 'a'), '1');
});

test('getCookie keeps equals signs inside values', () => {
    assert.equal(getCookie(req({cookie: 'token=a=b=c'}), 'token'), 'a=b=c');
});

test('getCookie does not match on a name suffix', () => {
    assert.equal(getCookie(req({cookie: 'xsession_id=1'}), 'session_id'), undefined);
});

test('getCookie returns undefined for missing or malformed cookies', () => {
    assert.equal(getCookie(req({}), 'session_id'), undefined);
    assert.equal(getCookie(req({cookie: 'session_id=%E0%A4%A'}), 'session_id'), undefined);
});