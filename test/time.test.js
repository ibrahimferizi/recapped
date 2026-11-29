import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dayKey, addDays, startOfDay, endOfDay} from '../lib/time.js';

function hoursIn(key) {
    return (endOfDay(key).getTime() + 1 - startOfDay(key).getTime()) / 3600000;
}

test('dayKey follows the Skopje calendar day', () => {
    assert.equal(dayKey(new Date('2026-11-28T22:30:00Z')), '2026-11-28');
    assert.equal(dayKey(new Date('2026-11-28T23:30:00Z')), '2026-11-29');
    assert.equal(dayKey(new Date('2026-07-01T21:59:00Z')), '2026-07-01');
    assert.equal(dayKey(new Date('2026-07-01T22:00:00Z')), '2026-07-02');
});

test('addDays crosses month, year and leap boundaries', () => {
    assert.equal(addDays('2026-11-30', 1), '2026-12-01');
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addDays('2026-03-01', -1), '2026-02-28');
    assert.equal(addDays('2028-02-28', 1), '2028-02-29');
});

test('startOfDay is local midnight in winter and summer', () => {
    assert.equal(startOfDay('2026-11-28').toISOString(), '2026-11-27T23:00:00.000Z');
    assert.equal(startOfDay('2026-07-01').toISOString(), '2026-06-30T22:00:00.000Z');
});

test('endOfDay is the last millisecond of the local day', () => {
    assert.equal(endOfDay('2026-11-28').toISOString(), '2026-11-28T22:59:59.999Z');
    assert.equal(endOfDay('2026-07-01').toISOString(), '2026-07-01T21:59:59.999Z');
});

test('the day the clocks go back lasts 25 hours', () => {
    assert.equal(hoursIn('2026-10-25'), 25);
    assert.equal(endOfDay('2026-10-25').toISOString(), '2026-10-25T22:59:59.999Z');
});

test('the day the clocks go forward lasts 23 hours', () => {
    assert.equal(hoursIn('2026-03-29'), 23);
});

test('consecutive days have no gap or overlap', () => {
    for (const key of ['2026-03-28', '2026-03-29', '2026-10-24', '2026-10-25', '2026-11-28']) {
        assert.equal(endOfDay(key).getTime() + 1, startOfDay(addDays(key, 1)).getTime());
    }
});