export const TZ = 'Europe/Skopje';

const partsFormatters = new Map();

function partsFormatter(tz) {
    if (!partsFormatters.has(tz)) {
        partsFormatters.set(tz, new Intl.DateTimeFormat('en-US', {
            timeZone: tz,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23'
        }));
    }

    return partsFormatters.get(tz);
}

function zonedParts(date, tz) {
    const parts = {};

    for (const {type, value} of partsFormatter(tz).formatToParts(date)) {
        if (type !== 'literal') {
            parts[type] = Number(value);
        }
    }

    return parts;
}

function offsetMs(date, tz) {
    const p = zonedParts(date, tz);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);

    return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

export function dayKey(date, tz = TZ) {
    const p = zonedParts(date, tz);
    const month = String(p.month).padStart(2, '0');
    const day = String(p.day).padStart(2, '0');

    return `${p.year}-${month}-${day}`;
}

export function addDays(key, n) {
    const [y, m, d] = key.split('-').map(Number);

    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function startOfDay(key, tz = TZ) {
    const [y, m, d] = key.split('-').map(Number);
    const guess = Date.UTC(y, m - 1, d);
    const first = guess - offsetMs(new Date(guess), tz);

    return new Date(guess - offsetMs(new Date(first), tz));
}

export function endOfDay(key, tz = TZ) {
    return new Date(startOfDay(addDays(key, 1), tz).getTime() - 1);
}

export function formatInZone(date, tz = TZ, locale = 'en-GB') {
    return new Intl.DateTimeFormat(locale, {
        timeZone: tz,
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZoneName: 'short'
    }).format(date);
}