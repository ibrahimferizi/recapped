import {guard, redis} from '../lib/shared.js';
import {createAccessStore} from '../lib/accessStore.js';
import {createCodes} from '../lib/code.js';
import {createMailer} from '../lib/mail.js';
import {emailKey, parseEmails} from '../lib/queue.js';

const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
const MAX_EMAIL_LENGTH = 254;
const MAX_NAME_LENGTH = 60;
const MAX_CODE_LENGTH = 12;
const CODE_MINUTES = 10;
const LIMITS = {
    request: {key: 'access-request', limit: 5, windowSeconds: 600},
    verify: {key: 'access-verify', limit: 20, windowSeconds: 600},
    status: {key: 'access-status', limit: 60, windowSeconds: 600}
};

function cleanEmail(value) {
    const email = typeof value === 'string' ? value.trim().toLowerCase() : '';

    return email.length <= MAX_EMAIL_LENGTH && EMAIL.test(email) ? email : null;
}

function cleanName(value) {
    return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_NAME_LENGTH) : '';
}

export function createHandler({guard, store, codes, mailer, protectedEmails = [], log = console.log}) {
    const owners = new Set(protectedEmails.map(emailKey));

    async function requestCode({email, body, res}) {
        const issued = await codes.issue({email, name: cleanName(body.name)});

        if (!issued.ok) {
            if (issued.reason === 'COOLDOWN') {
                return res.status(429).json({
                    error: 'Please wait before asking for another code',
                    retryAfter: issued.retryAfter
                });
            }

            return res.status(503).json({error: 'Too many codes were sent today, please try again tomorrow'});
        }

        try {
            await mailer.send({
                to: email,
                subject: 'Your Recapped code',
                text: `Your Recapped code is ${issued.code}.\n\nIt expires in ${CODE_MINUTES} minutes. If you did not ask for it, you can ignore this email.\n`
            });
        } catch (error) {
            await codes.revoke(email);
            log(JSON.stringify({event: 'access_mail_failed', version: 1, code: error.code || 'UNKNOWN'}));

            return res.status(502).json({error: 'We could not send the email, please try again later'});
        }

        return res.status(200).json({ok: true, expiresInMinutes: CODE_MINUTES});
    }

    async function verifyCode({email, body, res}) {
        const code = typeof body.code === 'string' ? body.code.slice(0, MAX_CODE_LENGTH) : '';
        const result = await codes.verify({email, code});

        if (!result.ok) {
            if (result.reason === 'WRONG') {
                return res.status(400).json({error: 'That code is not right', attemptsLeft: result.attemptsLeft});
            }

            if (result.reason === 'LOCKED') {
                return res.status(429).json({error: 'Too many wrong attempts, please ask for a new code'});
            }

            return res.status(400).json({error: 'That code has expired, please ask for a new one'});
        }

        if (owners.has(email)) {
            return res.status(200).json({state: 'protected', email});
        }

        const joined = await store.join({email, name: result.name});

        log(JSON.stringify({event: 'access_joined', version: 1, state: joined.state}));

        return res.status(200).json({...joined, email});
    }

    async function checkStatus({email, body, res}) {
        const current = await store.status({email, token: body.token});

        if (!current) {
            return res.status(404).json({error: 'No access request found'});
        }

        return res.status(200).json(current);
    }

    const actions = {request: requestCode, verify: verifyCode, status: checkStatus};

    return async function handler(req, res) {
        res.setHeader('Cache-Control', 'no-store');

        if (!await guard(req, res, {method: 'POST'})) {
            return;
        }

        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const action = Object.hasOwn(actions, body.action) ? body.action : null;

        if (!action) {
            return res.status(400).json({error: 'Unknown action'});
        }

        if (!await guard(req, res, {method: 'POST', ipLimit: LIMITS[action]})) {
            return;
        }

        const email = cleanEmail(body.email);

        if (!email) {
            return res.status(400).json({error: 'Enter a valid email address'});
        }

        try {
            return await actions[action]({email, body, res});
        } catch (error) {
            log(JSON.stringify({event: 'access_failed', version: 1, action, error: error.code || error.name}));

            return res.status(503).json({error: 'Access requests are unavailable right now'});
        }
    };
}

let handler;

export default function access(req, res) {
    handler ??= createHandler({
        guard,
        store: createAccessStore({redis}),
        codes: createCodes({redis, secret: process.env.ACCESS_CODE_SECRET}),
        protectedEmails: parseEmails(process.env.ACCESS_PROTECTED_EMAILS),
        mailer: createMailer({
            clientId: process.env.GMAIL_CLIENT_ID,
            clientSecret: process.env.GMAIL_CLIENT_SECRET,
            refreshToken: process.env.GMAIL_REFRESH_TOKEN,
            sender: process.env.GMAIL_SENDER
        })
    });

    return handler(req, res);
}