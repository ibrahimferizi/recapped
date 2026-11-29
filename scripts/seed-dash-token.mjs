import {redis} from '../lib/shared.js';
import {createSpotifyDash, DASHBOARD_OAUTH_CLIENT_ID} from '../lib/spotifyDash.js';
import {emailKey} from '../lib/queue.js';

const REQUIRED = ['DASH_TOKEN_KEY', 'VITE_CLIENT_ID', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN'];
const missing = REQUIRED.filter(name => !process.env[name]);

if (missing.length) {
    console.error(`Missing in .env.local: ${missing.join(', ')}`);
    process.exit(1);
}

function readHidden(prompt) {
    return new Promise((resolve, reject) => {
        if (!process.stdin.isTTY) {
            let data = '';

            process.stdin.setEncoding('utf8');
            process.stdin.on('data', chunk => {
                data += chunk;
            });
            process.stdin.on('end', () => resolve(data.trim()));
            process.stdin.on('error', reject);

            return;
        }

        let value = '';

        process.stdout.write(prompt);
        process.stdin.setRawMode(true);
        process.stdin.resume();
        process.stdin.setEncoding('utf8');

        const onData = chunk => {
            for (const char of chunk) {
                if (char === '\r' || char === '\n') {
                    process.stdin.setRawMode(false);
                    process.stdin.pause();
                    process.stdin.off('data', onData);
                    process.stdout.write('\n');
                    resolve(value.trim());

                    return;
                }

                if (char === '\u0003') {
                    process.stdout.write('\n');
                    process.exit(130);
                }

                value = char === '\u007f' || char === '\b' ? value.slice(0, -1) : value + char;
            }
        };

        process.stdin.on('data', onData);
    });
}

const protectedEmails = (process.env.ACCESS_PROTECTED_EMAILS || '').split(',').map(emailKey).filter(Boolean);

console.log(`Redis: ${new URL(process.env.UPSTASH_REDIS_REST_URL).host}`);
console.log('Use a refresh_token from a private window that you closed right after copying it.');

const token = await readHidden('Paste the refresh token (hidden): ');

if (!token) {
    console.error('No token given, nothing was saved.');
    process.exit(1);
}

const dash = createSpotifyDash({
    redis,
    secretKey: process.env.DASH_TOKEN_KEY,
    oauthClientId: DASHBOARD_OAUTH_CLIENT_ID,
    appClientId: process.env.VITE_CLIENT_ID,
    protectedEmails
});

await dash.vault.save(token);

try {
    const users = await dash.withSession(api => api.list());

    console.log(`Saved and verified: the dashboard lists ${users.length} users. The pasted token has been replaced by a newer one in Redis.`);
} catch (error) {
    console.error(`Saved, but the check failed with ${error.code || error.name}. The token may be wrong or already used.`);
    process.exit(1);
}