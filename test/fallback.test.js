import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {
    FALLBACK_FAMILIES,
    FALLBACK_STYLE_COUNT,
    hexToHsl,
    pickFallbackFamily,
    fallbackImagePath
} from '../src/fallback.js';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.01, `${actual} vs ${expected}`);

test('hexToHsl handles pure colors', () => {
    const red = hexToHsl('ff0000');
    const green = hexToHsl('#00ff00');
    const blue = hexToHsl('0000ff');

    near(red.h, 0);
    near(green.h, 120);
    near(blue.h, 240);
    near(red.s, 1);
    near(red.l, 0.5);
});

test('hexToHsl treats grays as unsaturated', () => {
    assert.equal(hexToHsl('808080').s, 0);
    near(hexToHsl('ffffff').l, 1);
    near(hexToHsl('000000').l, 0);
});

test('clear hues map to their families', () => {
    assert.equal(pickFallbackFamily(['ff0000'], 0), 'red');
    assert.equal(pickFallbackFamily(['ffb000'], 0), 'amber');
    assert.equal(pickFallbackFamily(['00a000'], 0), 'green');
    assert.equal(pickFallbackFamily(['0090ff'], 0), 'blue');
    assert.equal(pickFallbackFamily(['a000ff'], 0), 'purple');
});

test('hue wraps around so deep pink-reds stay red', () => {
    assert.equal(pickFallbackFamily(['ff0030'], 0), 'red');
});

test('grays, near-black and near-white map to neutral', () => {
    assert.equal(pickFallbackFamily(['c1c6c7'], 0), 'neutral');
    assert.equal(pickFallbackFamily(['010000'], 0), 'neutral');
    assert.equal(pickFallbackFamily(['fafafa'], 0), 'neutral');
});

test('invalid or empty colors map to neutral', () => {
    assert.equal(pickFallbackFamily([], 0), 'neutral');
    assert.equal(pickFallbackFamily(['zzzzzz', 'nope'], 0), 'neutral');
});

test('a leading # is accepted', () => {
    assert.equal(pickFallbackFamily(['#ff0000'], 0), 'red');
});

test('each variant looks at a different color', () => {
    const colors = ['ff0000', '00a000', '0090ff'];

    assert.equal(pickFallbackFamily(colors, 0), 'red');
    assert.equal(pickFallbackFamily(colors, 1), 'blue');
    assert.equal(pickFallbackFamily(colors, 2), 'green');
});

test('the image path combines family and style', () => {
    assert.equal(fallbackImagePath(['ff0000'], 0), '/images/fallback/bg-red-0.jpg');
    assert.equal(fallbackImagePath(['c1c6c7'], 2), '/images/fallback/bg-neutral-2.jpg');
});

test('variants beyond the style count wrap around', () => {
    assert.equal(fallbackImagePath(['ff0000'], 3), fallbackImagePath(['ff0000'], 0));
});

test('every family and style has an image file in the repo', () => {
    for (const family of FALLBACK_FAMILIES) {
        for (let style = 0; style < FALLBACK_STYLE_COUNT; style++) {
            const file = `public/images/fallback/bg-${family}-${style}.jpg`;

            assert.ok(existsSync(file), file);
        }
    }
});