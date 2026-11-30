import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planBatch, estimateDay, sortQueue, reconcile, parseEmails} from '../lib/queue.js';

const NOON = new Date('2026-11-28T11:00:00Z');

function person(name, requestedAt, extra = {}) {
    return {email: `${name}@example.com`, name, requestedAt, ...extra};
}

function names(users) {
    return users.map(user => user.name);
}

test('an empty dashboard fills from the queue in request order', () => {
    const queue = [person('f', 6), person('c', 3), person('a', 1), person('e', 5), person('b', 2), person('d', 4)];
    const plan = planBatch({now: NOON, capacity: 4, active: [], queue});

    assert.deepEqual(names(plan.add), ['a', 'b', 'c', 'd']);
    assert.deepEqual(names(plan.next.queue), ['e', 'f']);
    assert.deepEqual(plan.remove, []);
    assert.ok(plan.add.every(user => user.startDay === '2026-11-28'));
});

test('waiting people get tomorrow, then the day after, by position', () => {
    const queue = Array.from({length: 10}, (_, i) => person(`u${i}`, i));
    const plan = planBatch({now: NOON, capacity: 4, active: [], queue});

    assert.deepEqual(plan.estimates.map(e => e.day), [
        '2026-11-29', '2026-11-29', '2026-11-29', '2026-11-29', '2026-11-30', '2026-11-30'
    ]);
});

test('only as many of yesterday\'s users come off as the queue needs, oldest first', () => {
    const active = ['a', 'b', 'c', 'd'].map((name, i) => person(name, i, {startDay: '2026-11-27'}));
    const queue = [person('e', 10), person('f', 11), person('g', 12)];
    const plan = planBatch({now: NOON, capacity: 4, active, queue});

    assert.deepEqual(names(plan.remove), ['a', 'b', 'c']);
    assert.deepEqual(names(plan.add), ['e', 'f', 'g']);
    assert.deepEqual(names(plan.next.active), ['d', 'e', 'f', 'g']);
    assert.deepEqual(plan.next.queue, []);
});

test('with nobody waiting nobody is removed', () => {
    const active = ['a', 'b', 'c', 'd'].map((name, i) => person(name, i, {startDay: '2026-11-20'}));
    const plan = planBatch({now: NOON, capacity: 4, active, queue: []});

    assert.deepEqual(plan.remove, []);
    assert.deepEqual(names(plan.next.active), ['a', 'b', 'c', 'd']);
});

test('the longest staying people are removed first', () => {
    const active = [
        person('d', 4, {startDay: '2026-11-27'}),
        person('b', 2, {startDay: '2026-11-26'}),
        person('a', 1, {startDay: '2026-11-25'}),
        person('c', 3, {startDay: '2026-11-27'})
    ];
    const plan = planBatch({now: NOON, capacity: 4, active, queue: [person('x', 10), person('y', 11)]});

    assert.deepEqual(names(plan.remove), ['a', 'b']);
});

test('free slots are filled before anyone is removed', () => {
    const active = [person('a', 1, {startDay: '2026-11-26'}), person('b', 2, {startDay: '2026-11-27'})];
    const queue = [person('x', 10), person('y', 11), person('z', 12)];
    const plan = planBatch({now: NOON, capacity: 4, active, queue});

    assert.deepEqual(names(plan.add), ['x', 'y', 'z']);
    assert.deepEqual(names(plan.remove), ['a']);
    assert.deepEqual(names(plan.next.active), ['b', 'x', 'y', 'z']);
});

test('people inside their day are never removed however long the queue is', () => {
    const active = ['a', 'b', 'c', 'd'].map((name, i) => person(name, i, {startDay: '2026-11-28'}));
    const queue = [person('x', 10), person('y', 11), person('z', 12)];
    const plan = planBatch({now: NOON, capacity: 4, active, queue});

    assert.deepEqual(plan.remove, []);
    assert.deepEqual(plan.add, []);
    assert.deepEqual(names(plan.next.queue), ['x', 'y', 'z']);
});

test('a lowered capacity removes the oldest extra person even with nobody waiting', () => {
    const active = ['a', 'b', 'c', 'd'].map((name, i) => person(name, i, {startDay: '2026-11-27'}));
    const plan = planBatch({now: NOON, capacity: 3, active, queue: []});

    assert.deepEqual(names(plan.remove), ['a']);
    assert.deepEqual(names(plan.next.active), ['b', 'c', 'd']);
});

test('running the batch twice on the same day changes nothing the second time', () => {
    const queue = Array.from({length: 6}, (_, i) => person(`u${i}`, i));
    const first = planBatch({now: NOON, capacity: 4, active: [], queue});
    const second = planBatch({
        now: new Date('2026-11-28T11:05:00Z'),
        capacity: 4,
        active: first.next.active,
        queue: first.next.queue
    });

    assert.deepEqual(second.remove, []);
    assert.deepEqual(second.add, []);
    assert.deepEqual(second.next, first.next);
});

test('a lower capacity admits fewer people', () => {
    const queue = Array.from({length: 5}, (_, i) => person(`u${i}`, i));
    const plan = planBatch({now: NOON, capacity: 3, active: [], queue});

    assert.equal(plan.add.length, 3);
    assert.equal(plan.next.queue.length, 2);
});

test('zero capacity admits nobody and gives no estimates', () => {
    const plan = planBatch({now: NOON, capacity: 0, active: [], queue: [person('a', 1)]});

    assert.deepEqual(plan.add, []);
    assert.deepEqual(plan.estimates, [{email: 'a@example.com', day: null}]);
});

test('duplicate emails in different case are admitted once', () => {
    const queue = [
        {email: 'Same@Example.com', name: 'first', requestedAt: 1},
        {email: 'same@example.com ', name: 'second', requestedAt: 2}
    ];
    const plan = planBatch({now: NOON, capacity: 4, active: [], queue});

    assert.deepEqual(names(plan.add), ['first']);
    assert.deepEqual(plan.next.queue, []);
});

test('someone already active today is not added again', () => {
    const active = [person('a', 1, {startDay: '2026-11-28'})];
    const plan = planBatch({now: NOON, capacity: 4, active, queue: [person('a', 5), person('b', 6)]});

    assert.deepEqual(names(plan.add), ['b']);
    assert.deepEqual(names(plan.next.active), ['a', 'b']);
});

test('the day changes at Skopje midnight, not UTC midnight', () => {
    const active = [person('a', 1, {startDay: '2026-11-28'})];
    const queue = [person('b', 5)];
    const before = planBatch({now: new Date('2026-11-28T22:30:00Z'), capacity: 1, active, queue});
    const after = planBatch({now: new Date('2026-11-28T23:30:00Z'), capacity: 1, active, queue});

    assert.deepEqual(before.remove, []);
    assert.deepEqual(before.add, []);
    assert.deepEqual(names(after.remove), ['a']);
    assert.deepEqual(names(after.add), ['b']);
    assert.equal(after.today, '2026-11-29');
});

test('parseEmails splits, trims, lowercases and drops blanks', () => {
    assert.deepEqual(parseEmails(' Owner@Example.com, ,friend@example.com ,'), ['owner@example.com', 'friend@example.com']);
    assert.deepEqual(parseEmails(undefined), []);
    assert.deepEqual(parseEmails(''), []);
});

test('extra fields on queue entries survive', () => {
    const plan = planBatch({now: NOON, capacity: 4, active: [], queue: [person('a', 1, {token: 'abc'})]});

    assert.equal(plan.add[0].token, 'abc');
});

test('ties in request time are broken by email', () => {
    const sorted = sortQueue([person('b', 1), person('a', 1)]);

    assert.deepEqual(names(sorted), ['a', 'b']);
});

test('estimateDay rounds the position up to whole days', () => {
    const today = '2026-11-28';

    assert.equal(estimateDay({today, position: 1, capacity: 4}), '2026-11-29');
    assert.equal(estimateDay({today, position: 4, capacity: 4}), '2026-11-29');
    assert.equal(estimateDay({today, position: 5, capacity: 4}), '2026-11-30');
    assert.equal(estimateDay({today, position: 0, capacity: 4}), null);
    assert.equal(estimateDay({today, position: 1, capacity: 0}), null);
});

test('reconcile finds people missing from the dashboard and unexpected extras', () => {
    const active = [person('a', 1), person('b', 2)];
    const dashboard = [
        {email: 'A@example.com'},
        {email: 'owner@example.com'},
        {email: 'stranger@example.com'}
    ];
    const result = reconcile({dashboard, active, protectedEmails: ['Owner@Example.com']});

    assert.deepEqual(names(result.missing), ['b']);
    assert.deepEqual(result.unexpected, [{email: 'stranger@example.com'}]);
});

test('an add budget caps admissions and keeps more people in place', () => {
    const active = ['a', 'b', 'c', 'd'].map((name, i) => person(name, i, {startDay: '2026-11-27'}));
    const queue = [person('x', 10), person('y', 11), person('z', 12)];
    const plan = planBatch({now: NOON, capacity: 4, active, queue, maxAdds: 1});

    assert.deepEqual(names(plan.add), ['x']);
    assert.deepEqual(names(plan.remove), ['a']);
    assert.deepEqual(names(plan.next.queue), ['y', 'z']);
    assert.deepEqual(names(plan.next.active), ['b', 'c', 'd', 'x']);
});

test('with no budget nobody is added and nobody is removed', () => {
    const active = ['a', 'b', 'c', 'd'].map((name, i) => person(name, i, {startDay: '2026-11-27'}));
    const plan = planBatch({now: NOON, capacity: 4, active, queue: [person('x', 10)], maxAdds: 0});

    assert.deepEqual(plan.add, []);
    assert.deepEqual(plan.remove, []);
    assert.deepEqual(names(plan.next.queue), ['x']);
});

test('a budget bigger than the room changes nothing', () => {
    const queue = Array.from({length: 6}, (_, i) => person(`u${i}`, i));
    const plan = planBatch({now: NOON, capacity: 4, active: [], queue, maxAdds: 99});

    assert.equal(plan.add.length, 4);
});

test('a negative budget is treated as none', () => {
    const plan = planBatch({now: NOON, capacity: 4, active: [], queue: [person('a', 1)], maxAdds: -3});

    assert.deepEqual(plan.add, []);
});