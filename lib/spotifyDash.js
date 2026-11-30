import {randomUUID} from 'node:crypto';
import {encrypt, decrypt} from './secret.js';
import {emailKey} from './queue.js';

export const DASHBOARD_OAUTH_CLIENT_ID = 'cfe923b2d660439caf2b557b21f31221';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const DASHBOARD_URL = 'https://developer.spotify.com';
const TOKEN_KEY = 'recapped:access:dash:token';
const LOCK_KEY = 'recapped:access:dash:lock';
const SAVE_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 10000;
const UNLOCK = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
end
return 0
`;

export class DashError extends Error {
    constructor(code, message, extra = {}) {
        super(message);
        this.name = 'DashError';
        this.code = code;
        Object.assign(this, extra);
    }
}

async function send(fetchImpl, url, init) {
    try {
        return await fetchImpl(url, {...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)});
    } catch {
        throw new DashError('NETWORK', 'The request to Spotify failed or timed out');
    }
}

export function createTokenVault({redis, secretKey, randomId = randomUUID}) {
    return {
        async load() {
            const stored = await redis.get(TOKEN_KEY);

            return stored ? decrypt(secretKey, stored) : null;
        },

        async save(token) {
            await redis.set(TOKEN_KEY, encrypt(secretKey, token));
        },

        async acquire(ttlSeconds = 120) {
            const id = randomId();
            const locked = await redis.set(LOCK_KEY, id, {nx: true, ex: ttlSeconds});

            return locked ? id : null;
        },

        async release(id) {
            await redis.eval(UNLOCK, [LOCK_KEY], [id]);
        }
    };
}

async function readBody(res) {
    const text = await res.text();

    try {
        return {text, data: text ? JSON.parse(text) : null};
    } catch {
        return {text, data: null};
    }
}

function isRateLimit(error) {
    return error.code === 'HTTP' && (error.status === 429 || /24[\s-]?hours?/i.test(String(error.detail || '')));
}

function detailOf(error) {
    return error.detail ? {detail: error.detail} : {};
}

export function createSpotifyDash({
                                      redis,
                                      secretKey,
                                      oauthClientId,
                                      appClientId,
                                      protectedEmails = [],
                                      limit = 5,
                                      lockSeconds = 120,
                                      fetchImpl = fetch
                                  }) {
    const vault = createTokenVault({redis, secretKey});
    const protectedKeys = new Set(protectedEmails.map(emailKey));
    const usersPath = `/api/ws4d/warp/clients/${appClientId}/users`;

    async function refresh(refreshToken) {
        const res = await send(fetchImpl, TOKEN_URL, {
            method: 'POST',
            headers: {'Content-Type': 'application/x-www-form-urlencoded'},
            body: new URLSearchParams({
                grant_type: 'refresh_token',
                client_id: oauthClientId,
                refresh_token: refreshToken
            })
        });
        const {data} = await readBody(res);

        if (!res.ok || !data?.access_token) {
            const invalid = data?.error === 'invalid_grant';

            throw new DashError(
                invalid ? 'INVALID_GRANT' : 'REFRESH_FAILED',
                invalid ? 'The dashboard refresh token is no longer valid' : `Token refresh failed with ${res.status}`,
                {status: res.status}
            );
        }

        return data;
    }

    async function saveRotated(token) {
        for (let attempt = 1; attempt <= SAVE_ATTEMPTS; attempt++) {
            try {
                await vault.save(token);
                return;
            } catch {
                continue;
            }
        }

        throw new DashError('TOKEN_SAVE_FAILED', 'Could not store the rotated refresh token');
    }

    function createApi(accessToken) {
        async function call(path, {method = 'GET', body} = {}) {
            const headers = {Authorization: `Bearer ${accessToken}`, Accept: 'application/json'};

            if (body || method !== 'GET') {
                headers['Content-Type'] = 'application/json';
            }

            const res = await send(fetchImpl, `${DASHBOARD_URL}${path}`, {
                method,
                headers,
                body: body ? JSON.stringify(body) : undefined
            });
            const {text, data} = await readBody(res);

            if (!res.ok) {
                throw new DashError('HTTP', `Dashboard ${method} request failed with ${res.status}`, {
                    status: res.status,
                    detail: text.slice(0, 200)
                });
            }

            return data;
        }

        async function list() {
            const data = await call(`/api/s4d/warp/clients/${appClientId}/users`);

            if (!Array.isArray(data?.users)) {
                throw new DashError('BAD_RESPONSE', 'The dashboard user list has an unexpected shape');
            }

            return data.users.map(({id, name, email, createdAt}) => ({id, name, email, createdAt}));
        }

        async function add({name, email}) {
            const cleanEmail = String(email).trim();
            const cleanName = String(name || '').trim().slice(0, 60) || cleanEmail.split('@')[0];

            return call(usersPath, {
                method: 'POST',
                body: {name: cleanName, email: cleanEmail, clientId: appClientId}
            });
        }

        async function remove(id) {
            return call(`${usersPath}/id/${encodeURIComponent(id)}`, {method: 'DELETE'});
        }

        async function apply({remove: toRemove = [], add: toAdd = []}) {
            const before = await list();
            const idByEmail = new Map(before.map(user => [emailKey(user.email), user.id]));
            const removed = [];
            const added = [];
            const created = [];
            const deferred = [];
            const failed = [];
            let count = before.length;
            let limited = false;

            for (const user of toRemove) {
                const key = emailKey(user.email);

                if (protectedKeys.has(key)) {
                    failed.push({email: user.email, op: 'remove', code: 'PROTECTED'});
                    continue;
                }

                const id = idByEmail.get(key);

                if (!id) {
                    removed.push(user.email);
                    continue;
                }

                try {
                    await remove(id);
                    idByEmail.delete(key);
                    count -= 1;
                    removed.push(user.email);
                } catch (error) {
                    failed.push({
                        email: user.email,
                        op: 'remove',
                        code: error.code || 'ERROR',
                        status: error.status, ...detailOf(error)
                    });
                }
            }

            for (const user of toAdd) {
                const key = emailKey(user.email);

                if (idByEmail.has(key)) {
                    added.push(user.email);
                    continue;
                }

                if (limited) {
                    deferred.push(user.email);
                    continue;
                }

                if (count >= limit) {
                    failed.push({email: user.email, op: 'add', code: 'NO_ROOM'});
                    continue;
                }

                try {
                    await add(user);
                    idByEmail.set(key, null);
                    count += 1;
                    created.push(user.email);
                    added.push(user.email);
                } catch (error) {
                    if (isRateLimit(error)) {
                        limited = true;
                        deferred.push(user.email);
                        continue;
                    }

                    failed.push({
                        email: user.email,
                        op: 'add',
                        code: error.code || 'ERROR',
                        status: error.status, ...detailOf(error)
                    });
                }
            }

            return {removed, added, created, deferred, failed, after: await list()};
        }

        return {list, add, remove, apply};
    }

    async function withSession(task) {
        const lockId = await vault.acquire(lockSeconds);

        if (!lockId) {
            throw new DashError('LOCKED', 'Another dashboard run is in progress');
        }

        try {
            const stored = await vault.load();

            if (!stored) {
                throw new DashError('NO_TOKEN', 'No dashboard refresh token has been stored');
            }

            const data = await refresh(stored);

            if (data.refresh_token && data.refresh_token !== stored) {
                await saveRotated(data.refresh_token);
            }

            return await task(createApi(data.access_token));
        } finally {
            await vault.release(lockId).catch(() => {
            });
        }
    }

    return {vault, withSession};
}