const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const REQUEST_TIMEOUT_MS = 10000;
const EXPIRY_MARGIN_SECONDS = 60;
const ADDRESS = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

export class MailError extends Error {
    constructor(code, message, extra = {}) {
        super(message);
        this.name = 'MailError';
        this.code = code;
        Object.assign(this, extra);
    }
}

function encodeHeader(value) {
    if (/^[\x20-\x7e]*$/.test(value)) {
        return value;
    }

    return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

function plainHeader(value, label) {
    const text = String(value ?? '');

    if (/[\r\n]/.test(text)) {
        throw new MailError('BAD_HEADER', `${label} must not contain line breaks`);
    }

    return text;
}

export function buildMessage({from, fromName = '', to, subject, text}) {
    const fromAddress = plainHeader(from, 'Sender');
    const recipient = plainHeader(to, 'Recipient').trim();
    const name = plainHeader(fromName, 'Sender name');

    if (!ADDRESS.test(fromAddress)) {
        throw new MailError('BAD_SENDER', 'The sender address is not valid');
    }

    if (!ADDRESS.test(recipient)) {
        throw new MailError('BAD_RECIPIENT', 'The recipient address is not valid');
    }

    if (/[<>"]/.test(name)) {
        throw new MailError('BAD_HEADER', 'Sender name contains characters that are not allowed');
    }

    const body = Buffer.from(String(text ?? ''), 'utf8').toString('base64').match(/.{1,76}/g) || [];
    const headers = [
        `From: ${name ? `${encodeHeader(name)} <${fromAddress}>` : fromAddress}`,
        `To: ${recipient}`,
        `Subject: ${encodeHeader(plainHeader(subject, 'Subject'))}`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset="UTF-8"',
        'Content-Transfer-Encoding: base64'
    ];

    return `${headers.join('\r\n')}\r\n\r\n${body.join('\r\n')}`;
}

async function request(fetchImpl, url, init) {
    try {
        return await fetchImpl(url, {...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)});
    } catch {
        throw new MailError('NETWORK', 'The request to Google failed or timed out');
    }
}

async function readJson(res) {
    try {
        return await res.json();
    } catch {
        return null;
    }
}

export function createMailer({
                                 clientId,
                                 clientSecret,
                                 refreshToken,
                                 sender,
                                 senderName = 'Recapped',
                                 fetchImpl = fetch,
                                 now = () => Date.now()
                             }) {
    let cached = null;

    async function accessToken() {
        if (cached && cached.expiresAt > now()) {
            return cached.token;
        }

        const res = await request(fetchImpl, TOKEN_URL, {
            method: 'POST',
            headers: {'Content-Type': 'application/x-www-form-urlencoded'},
            body: new URLSearchParams({
                client_id: clientId,
                client_secret: clientSecret,
                refresh_token: refreshToken,
                grant_type: 'refresh_token'
            })
        });
        const data = await readJson(res);

        if (!res.ok || !data?.access_token) {
            throw new MailError('AUTH', 'Google refused to issue an access token', {
                status: res.status,
                reason: data?.error
            });
        }

        cached = {
            token: data.access_token,
            expiresAt: now() + Math.max(0, (data.expires_in ?? 0) - EXPIRY_MARGIN_SECONDS) * 1000
        };

        return cached.token;
    }

    function deliver(raw, token) {
        return request(fetchImpl, SEND_URL, {
            method: 'POST',
            headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
            body: JSON.stringify({raw})
        });
    }

    async function send({to, subject, text}) {
        const raw = Buffer.from(buildMessage({
            from: sender,
            fromName: senderName,
            to,
            subject,
            text
        })).toString('base64url');
        let res = await deliver(raw, await accessToken());

        if (res.status === 401) {
            cached = null;
            res = await deliver(raw, await accessToken());
        }

        if (!res.ok) {
            throw new MailError('SEND_FAILED', `Gmail refused the message with ${res.status}`, {status: res.status});
        }

        const data = await readJson(res);

        return {id: data?.id ?? null};
    }

    return {send};
}