import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encrypt, decrypt} from '../lib/secret.js';

const KEY = 'ab'.repeat(32);
const OTHER_KEY = 'cd'.repeat(32);

test('a value survives an encrypt and decrypt round trip', () => {
    assert.equal(decrypt(KEY, encrypt(KEY, 'refresh-token-value')), 'refresh-token-value');
    assert.equal(decrypt(KEY, encrypt(KEY, '')), '');
    assert.equal(decrypt(KEY, encrypt(KEY, 'päss wörd ✓')), 'päss wörd ✓');
});

test('the ciphertext does not contain the plaintext', () => {
    assert.ok(!encrypt(KEY, 'refresh-token-value').includes('refresh-token-value'));
});

test('every encryption uses a fresh nonce', () => {
    assert.notEqual(encrypt(KEY, 'same'), encrypt(KEY, 'same'));
});

test('the wrong key cannot decrypt', () => {
    assert.throws(() => decrypt(OTHER_KEY, encrypt(KEY, 'secret')));
});

test('a tampered payload is rejected', () => {
    const [version, iv, tag, data] = encrypt(KEY, 'secret').split('.');
    const flipped = (data[0] === 'A' ? 'B' : 'A') + data.slice(1);

    assert.throws(() => decrypt(KEY, [version, iv, tag, flipped].join('.')));
    assert.throws(() => decrypt(KEY, [version, iv, tag.slice(0, -2) + 'AA', data].join('.')));
});

test('malformed payloads are rejected', () => {
    assert.throws(() => decrypt(KEY, 'not-a-payload'));
    assert.throws(() => decrypt(KEY, 'v2.a.b.c'));
});

test('keys must be 64 hex characters', () => {
    assert.throws(() => encrypt('short', 'x'));
    assert.throws(() => encrypt('zz'.repeat(32), 'x'));
    assert.throws(() => encrypt(undefined, 'x'));
});