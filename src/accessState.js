const STORAGE_KEY = 'recapped_access';
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
const NETWORK_MESSAGE = 'We couldn’t reach the server. Please check your connection and try again.';
const GENERIC_MESSAGE = 'Something went wrong. Please try again in a moment.';

export function normalizeEmail(value) {
    return String(value ?? '').trim().toLowerCase();
}

export function isValidEmail(value) {
    const email = normalizeEmail(value);

    return email.length <= 254 && EMAIL.test(email);
}

export function normalizeCode(value) {
    return String(value ?? '').replace(/\s/g, '');
}

export function isValidCode(value) {
    return /^\d{6}$/.test(normalizeCode(value));
}

export function readSaved(storage) {
    try {
        const saved = JSON.parse(storage.getItem(STORAGE_KEY));

        if (typeof saved?.email === 'string' && typeof saved?.token === 'string' && saved.email && saved.token) {
            return {email: saved.email, token: saved.token};
        }
    } catch {
        return null;
    }

    return null;
}

export function writeSaved(storage, {email, token}) {
    try {
        storage.setItem(STORAGE_KEY, JSON.stringify({email, token}));
    } catch {
        return false;
    }

    return true;
}

export function clearSaved(storage) {
    try {
        storage.removeItem(STORAGE_KEY);
    } catch {
        return false;
    }

    return true;
}

export function formatDay(day, locale) {
    const date = new Date(`${day}T12:00:00Z`);

    if (Number.isNaN(date.getTime())) {
        return '';
    }

    return new Intl.DateTimeFormat(locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone: 'UTC'
    }).format(date);
}

function sentence(text) {
    const value = String(text).trim();

    return /[.!?]$/.test(value) ? value : `${value}.`;
}

export function secondsLeft(until, now) {
    return Math.max(0, Math.ceil((until - now) / 1000));
}

export function interpretRequest({status, data = {}}) {
    if (status === 200 && data.ok) {
        return {kind: 'sent'};
    }

    if (status === 0) {
        return {kind: 'error', message: NETWORK_MESSAGE};
    }

    if (status === 429 && typeof data.retryAfter === 'number') {
        return {kind: 'cooldown', seconds: Math.max(1, Math.ceil(data.retryAfter))};
    }

    if (status === 429) {
        return {kind: 'error', message: 'Too many attempts. Please wait a few minutes and try again.'};
    }

    if ([400, 502, 503].includes(status) && typeof data.error === 'string') {
        return {kind: 'error', message: sentence(data.error)};
    }

    return {kind: 'error', message: GENERIC_MESSAGE};
}

export function interpretVerify({status, data = {}}) {
    if (status === 200 && ['queued', 'active', 'protected'].includes(data.state)) {
        return {kind: 'joined', data};
    }

    if (status === 0) {
        return {kind: 'error', message: NETWORK_MESSAGE};
    }

    if (status === 400 && typeof data.attemptsLeft === 'number') {
        const left = data.attemptsLeft;

        return {
            kind: 'wrong',
            attemptsLeft: left,
            message: left > 0
                ? `That code isn’t right. ${left} ${left === 1 ? 'attempt' : 'attempts'} left.`
                : 'That code isn’t right. Please ask for a new one.'
        };
    }

    if (status === 400) {
        return {kind: 'expired', message: 'That code has expired. Please ask for a new one.'};
    }

    if (status === 429) {
        return {kind: 'locked', message: 'Too many attempts. Please wait a few minutes or ask for a new code.'};
    }

    return {kind: 'error', message: GENERIC_MESSAGE};
}

export function interpretStatus({status, data = {}}) {
    if (status === 200 && typeof data.state === 'string') {
        return {kind: 'status', data};
    }

    if (status === 404) {
        return {kind: 'gone'};
    }

    if (status === 0) {
        return {kind: 'error', message: NETWORK_MESSAGE};
    }

    if (status === 429) {
        return {kind: 'error', message: 'Too many checks right now. Please wait a minute and try again.'};
    }

    return {kind: 'error', message: 'We couldn’t check your place right now. Please try again in a moment.'};
}

export function describeStatus(data, email = '', locale) {
    const facts = email ? [{label: 'Email', value: email}] : [];

    if (data.state === 'queued') {
        if (Number.isInteger(data.position) && data.position > 0) {
            facts.push({label: 'Your place', value: `#${data.position}`});
        }

        if (data.day) {
            facts.push({label: 'Expected access', value: formatDay(data.day, locale)});
        }

        return {
            title: 'You’re in the queue.',
            facts,
            lines: [
                'Access opens early that morning, Skopje time. You’ll get an email as soon as you’re in.',
                'When you log in, use the Spotify account that has this email address.'
            ],
            action: null
        };
    }

    if (data.state === 'active') {
        return {
            title: 'You’re already in. You can try the app right now!',
            facts,
            lines: [
                `Your access is guaranteed until the end of ${formatDay(data.startDay, locale)}, Skopje time. If nobody is waiting, you may keep it for longer.`
            ],
            action: 'connect'
        };
    }

    if (data.state === 'protected') {
        return {
            title: 'You already have permanent access.',
            facts: [],
            lines: ['Just connect with Spotify.'],
            action: 'connect'
        };
    }

    if (data.state === 'ended') {
        return {
            title: 'Your access has ended.',
            facts,
            lines: ['Want another day? You can join the queue again.'],
            action: 'rejoin'
        };
    }

    return {
        title: 'We couldn’t find your place.',
        facts: [],
        lines: ['Please join the queue again.'],
        action: 'rejoin'
    };
}

export const DEFAULT_CALLOUT = {
    text: 'Only a few people can connect at a time. Join the queue to get your day.',
    action: 'Join the queue'
};

export function describeCallout(data, locale) {
    if (data?.state === 'queued' && Number.isInteger(data.position) && data.position > 0) {
        const day = data.day ? ` Expected access: ${formatDay(data.day, locale)}.` : '';

        return {text: `You’re #${data.position} in the queue.${day}`, action: 'View your place'};
    }

    if (data?.state === 'active') {
        return {text: 'You’re in! Your access is open right now.', action: 'See details'};
    }

    if (data?.state === 'protected') {
        return {text: 'You have permanent access. Connect with Spotify to continue.', action: 'See details'};
    }

    return DEFAULT_CALLOUT;
}