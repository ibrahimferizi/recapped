import dotenv from 'dotenv';
import { mkdirSync, writeFileSync } from 'node:fs';

dotenv.config({ path: '.env.local', quiet: true });

const KEY = process.env.POLLINATIONS_KEY;
const models = process.argv.slice(2);

if (!KEY || !KEY.startsWith('sk_') || models.length === 0) {
    console.error('Usage: node scripts/model-test.mjs <model> [model...]');
    process.exit(1);
}

const MOODS = {
    dark: 'dark dominant composition, strong contrast, concentrated highlights',
    bright: 'bright open composition, lighter overall appearance, airy negative space'
};

const PALETTES = {
    hex: '023e8a, 0096c7, 48cae4',
    names: 'deep ocean blue, bright cyan, pale sky blue'
};

function buildPrompt(palette, mood) {
    return `premium abstract visual identity artwork, vertical mobile poster, dominant palette ${palette}, pure abstract geometric design, non-representational, modular composition, layered geometry, rhythmic patterns, repeating modular forms, offset frames, geometric rhythm, ${mood}, modular graphic system, stacked geometric layers, cropped oversized forms, framing devices, rhythmic composition, bold negative space, high contrast, clean focal area in upper center, visual complexity around edges, lower section suitable for statistics overlay, modern branding artwork, graphic poster design, contemporary visual identity, generative design system, 2d graphic design, minimal depth, no humans, no people, no portraits, no faces, no eyes, no bodies, no silhouettes, no clothing, no musicians, no performers, no photography, no album covers, no typography, no text, no logos, no icons`;
}

mkdirSync('scripts/out', { recursive: true });

for (const model of models) {
    for (const [moodName, mood] of Object.entries(MOODS)) {
        for (const [paletteName, palette] of Object.entries(PALETTES)) {
            const file = `scripts/out/${model}-${moodName}-${paletteName}.jpg`;
            const url = `https://gen.pollinations.ai/image/${encodeURIComponent(buildPrompt(palette, mood))}?model=${encodeURIComponent(model)}&width=1080&height=1920&nologo=true`;
            const response = await fetch(url, { headers: { Authorization: `Bearer ${KEY}` } });

            if (!response.ok) {
                console.error('failed', file, response.status, await response.text());
                continue;
            }

            const buffer = Buffer.from(await response.arrayBuffer());
            writeFileSync(file, buffer);
            console.log('saved', file, Math.round(buffer.length / 1024) + ' KB');
        }
    }
}