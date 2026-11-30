import {dayKey, addDays} from './time.js';

export const emailKey = email => String(email).trim().toLowerCase();

export function sortQueue(queue) {
    return [...queue].sort((a, b) => a.requestedAt - b.requestedAt || emailKey(a.email).localeCompare(emailKey(b.email)));
}

export function estimateDay({today, position, capacity}) {
    if (!Number.isInteger(position) || position < 1 || !Number.isInteger(capacity) || capacity < 1) {
        return null;
    }

    return addDays(today, Math.ceil(position / capacity));
}

export function parseEmails(value) {
    return String(value || '').split(',').map(emailKey).filter(Boolean);
}

function byAge(a, b) {
    return String(a.startDay).localeCompare(String(b.startDay)) || a.requestedAt - b.requestedAt || emailKey(a.email).localeCompare(emailKey(b.email));
}

export function planBatch({now = new Date(), capacity, active, queue, maxAdds = Infinity}) {
    const today = dayKey(now);
    const kept = active.filter(user => user.startDay >= today);
    const expired = active.filter(user => user.startDay < today).sort(byAge);
    const taken = new Set(active.map(user => emailKey(user.email)));
    const candidates = [];

    for (const entry of sortQueue(queue)) {
        const key = emailKey(entry.email);

        if (taken.has(key)) {
            continue;
        }

        taken.add(key);
        candidates.push(entry);
    }

    const room = Math.max(0, capacity - kept.length);
    const allowed = Math.min(room, Math.max(0, maxAdds));
    const admitted = candidates.slice(0, allowed);
    const waiting = candidates.slice(allowed);
    const stays = Math.max(0, room - admitted.length);
    const remove = expired.slice(0, Math.max(0, expired.length - stays));
    const remaining = expired.slice(remove.length);
    const add = admitted.map(entry => ({...entry, startDay: today}));

    return {
        today,
        remove,
        add,
        next: {active: [...kept, ...remaining, ...add], queue: waiting},
        estimates: waiting.map((entry, index) => ({
            email: entry.email,
            day: estimateDay({today, position: index + 1, capacity})
        }))
    };
}

export function reconcile({dashboard, active, protectedEmails = []}) {
    const onDashboard = new Set(dashboard.map(user => emailKey(user.email)));
    const expected = new Set([...active, ...protectedEmails.map(email => ({email}))].map(user => emailKey(user.email)));

    return {
        missing: active.filter(user => !onDashboard.has(emailKey(user.email))),
        unexpected: dashboard.filter(user => !expected.has(emailKey(user.email)))
    };
}