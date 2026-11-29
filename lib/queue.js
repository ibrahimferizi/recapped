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

export function planBatch({now = new Date(), capacity, active, queue}) {
    const today = dayKey(now);
    const remove = active.filter(user => user.startDay < today);
    const kept = active.filter(user => user.startDay >= today);
    const taken = new Set(kept.map(user => emailKey(user.email)));
    const free = Math.max(0, capacity - kept.length);
    const add = [];
    const waiting = [];

    for (const entry of sortQueue(queue)) {
        const key = emailKey(entry.email);

        if (taken.has(key)) {
            continue;
        }

        taken.add(key);

        if (add.length < free) {
            add.push({...entry, startDay: today});
        } else {
            waiting.push(entry);
        }
    }

    return {
        today,
        remove,
        add,
        next: {active: [...kept, ...add], queue: waiting},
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