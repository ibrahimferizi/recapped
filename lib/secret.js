import {randomBytes, createCipheriv, createDecipheriv} from 'node:crypto';

const VERSION = 'v1';

function keyBuffer(secretKey) {
    if (typeof secretKey !== 'string' || !/^[0-9a-f]{64}$/i.test(secretKey)) {
        throw new Error('Encryption key must be 64 hex characters');
    }

    return Buffer.from(secretKey, 'hex');
}

export function encrypt(secretKey, plaintext) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', keyBuffer(secretKey), iv);
    const data = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);

    return [
        VERSION,
        iv.toString('base64url'),
        cipher.getAuthTag().toString('base64url'),
        data.toString('base64url')
    ].join('.');
}

export function decrypt(secretKey, payload) {
    const [version, iv, tag, data] = String(payload).split('.');

    if (version !== VERSION || !iv || !tag || data === undefined) {
        throw new Error('Unsupported encrypted payload');
    }

    const decipher = createDecipheriv('aes-256-gcm', keyBuffer(secretKey), Buffer.from(iv, 'base64url'));

    decipher.setAuthTag(Buffer.from(tag, 'base64url'));

    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}