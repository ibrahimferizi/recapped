import {createHash, timingSafeEqual} from 'node:crypto';
import {redis} from '../../lib/shared.js';
import {createAccessStore} from '../../lib/accessStore.js';
import {createSpotifyDash, DASHBOARD_OAUTH_CLIENT_ID} from '../../lib/spotifyDash.js';
import {createMailer} from '../../lib/mail.js';
import {createBatchRunner} from '../../lib/batch.js';
import {emailKey} from '../../lib/queue.js';

function digest(value) {
    return createHash('sha256').update(String(value)).digest();
}

function sameSecret(given, expected) {
    return timingSafeEqual(digest(given), digest(expected));
}

export function createHandler({runner, cronSecret, log = console.log}) {
    return async function handler(req, res) {
        res.setHeader('Cache-Control', 'no-store');

        if (req.method !== 'GET') {
            return res.status(405).json({error: 'Method not allowed'});
        }

        const given = req.headers?.authorization ?? '';

        if (!cronSecret || !sameSecret(given, `Bearer ${cronSecret}`)) {
            return res.status(401).json({error: 'Unauthorized'});
        }

        try {
            return res.status(200).json(await runner.run());
        } catch (error) {
            log(JSON.stringify({event: 'cron_batch_failed', version: 1, code: error.code || error.name}));

            return res.status(500).json({error: error.code || 'FAILED'});
        }
    };
}

function protectedEmails() {
    return (process.env.ACCESS_PROTECTED_EMAILS || '').split(',').map(emailKey).filter(Boolean);
}

let handler;

export default function batch(req, res) {
    handler ??= createHandler({
        cronSecret: process.env.CRON_SECRET,
        runner: createBatchRunner({
            store: createAccessStore({redis}),
            dash: createSpotifyDash({
                redis,
                secretKey: process.env.DASH_TOKEN_KEY,
                oauthClientId: DASHBOARD_OAUTH_CLIENT_ID,
                appClientId: process.env.VITE_CLIENT_ID,
                protectedEmails: protectedEmails()
            }),
            mailer: createMailer({
                clientId: process.env.GMAIL_CLIENT_ID,
                clientSecret: process.env.GMAIL_CLIENT_SECRET,
                refreshToken: process.env.GMAIL_REFRESH_TOKEN,
                sender: process.env.GMAIL_SENDER
            }),
            protectedEmails: protectedEmails(),
            alertEmail: process.env.ACCESS_ALERT_EMAIL
        })
    });

    return handler(req, res);
}