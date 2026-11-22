import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildPrompt, buildImageUrl, VARIANT_COUNT, IMAGE_MODEL} from '../lib/prompt.js';

const COLORS = ['c1c6c7', '5a548f', '0c0c09', '201005', '010000'];
const DEFAULT_GEOMETRY = 'modular composition, layered geometry, rhythmic patterns';

test('there are three variants', () => {
    assert.equal(VARIANT_COUNT, 3);
});

test('variant 0 uses the geometry of the genre', () => {
    assert.ok(buildPrompt(COLORS, 'hip-hop', 0).includes('bold asymmetry'));
    assert.ok(buildPrompt(COLORS, 'jazz', 0).includes('flowing curves'));
});

test('genre lookup ignores case', () => {
    assert.equal(buildPrompt(COLORS, 'Hip-Hop', 0), buildPrompt(COLORS, 'hip-hop', 0));
});

test('an unknown genre falls back to the default geometry', () => {
    assert.ok(buildPrompt(COLORS, 'polka', 0).includes(DEFAULT_GEOMETRY));
    assert.ok(buildPrompt(COLORS, '', 0).includes(DEFAULT_GEOMETRY));
});

test('genre names cannot reach object prototype properties', () => {
    for (const genre of ['constructor', '__proto__', 'toString']) {
        const prompt = buildPrompt(COLORS, genre, 0);
        assert.ok(prompt.includes(DEFAULT_GEOMETRY));
        assert.ok(!prompt.includes('function'));
        assert.ok(!prompt.includes('[object'));
    }
});

test('variants 1 and 2 ignore the genre', () => {
    assert.equal(buildPrompt(COLORS, 'hip-hop', 1), buildPrompt(COLORS, 'jazz', 1));
    assert.equal(buildPrompt(COLORS, 'hip-hop', 2), buildPrompt(COLORS, 'jazz', 2));
});

test('each variant leads with its own color picks', () => {
    assert.ok(buildPrompt(COLORS, '', 0).includes('dominant palette c1c6c7, 5a548f, 0c0c09,'));
    assert.ok(buildPrompt(COLORS, '', 1).includes('dominant palette 0c0c09, 201005, 5a548f,'));
    assert.ok(buildPrompt(COLORS, '', 2).includes('dominant palette 010000, 5a548f, c1c6c7,'));
});

test('short palettes are padded instead of producing undefined', () => {
    const prompt = buildPrompt(['ff0000'], 'rock', 2);

    assert.ok(prompt.includes('dominant palette ff0000, ff0000, ff0000,'));
    assert.ok(!prompt.includes('undefined'));
});

test('duplicate colors are removed before picking', () => {
    const prompt = buildPrompt(['ff0000', 'ff0000', '00ff00'], '', 0);

    assert.ok(prompt.includes('dominant palette ff0000, 00ff00, 00ff00,'));
});

test('the prompt keeps its safety negations and has no statistics phrase', () => {
    for (let variant = 0; variant < VARIANT_COUNT; variant++) {
        const prompt = buildPrompt(COLORS, 'pop', variant);

        assert.ok(prompt.includes('no faces'));
        assert.ok(prompt.includes('no text'));
        assert.ok(!prompt.includes('statistics'));
    }
});

test('the image url encodes the prompt and never carries a key', () => {
    const prompt = 'a b, c/d?e&f';
    const url = buildImageUrl(prompt);
    const base = 'https://gen.pollinations.ai/image/';
    const encoded = url.slice(base.length, url.indexOf('?'));

    assert.ok(url.startsWith(base));
    assert.equal(decodeURIComponent(encoded), prompt);
    assert.ok(url.includes(`model=${IMAGE_MODEL}`));
    assert.ok(url.includes('width=1080&height=1920'));
    assert.ok(!url.includes('key='));
});