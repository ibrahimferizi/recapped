import dotenv from 'dotenv';
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';

dotenv.config({ path: '.env.local', quiet: true });

const KEY = process.env.POLLINATIONS_KEY;
const OUT_DIR = 'public/images/fallback';

if (!KEY || !KEY.startsWith('sk_')) {
    console.error('No sk_ POLLINATIONS_KEY found in .env.local');
    process.exit(1);
}

const FAMILIES = {
    red: ['d62828', 'f77f00', '9d0208', 'ff5d5d', '370617'],
    amber: ['f77f00', 'fcbf49', 'e9c46a', 'd62828', '003049'],
    green: ['2d6a4f', '52b788', '95d5b2', '1b4332', 'd8f3dc'],
    blue: ['023e8a', '0096c7', '48cae4', '03045e', 'caf0f8'],
    purple: ['7209b7', 'b5179e', 'f72585', '3a0ca3', '4cc9f0'],
    neutral: ['f8f9fa', 'adb5bd', '6c757d', '343a40', '121212']
};

const GEOMETRY = 'modular composition, layered geometry, rhythmic patterns';

const VARIANTS = [
    {
        picks: [0, 1, 2],
        structure: 'repeating modular forms, offset frames, geometric rhythm',
        mood: 'dark dominant composition, strong contrast, concentrated highlights'
    },
    {
        picks: [2, 3, 1],
        structure: 'warped geometric ribbons, layered structures, dynamic movement',
        mood: 'bright open composition, lighter overall appearance, airy negative space'
    },
    {
        picks: [4, 1, 0],
        structure: 'optical patterns, stacked blocks, structured visual hierarchy',
        mood: 'bold color-driven composition, high energy, large color fields'
    }
];

function buildPrompt(palette, variantIndex) {
    const variant = VARIANTS[variantIndex];
    const dominant = variant.picks.map(i => palette[i]).join(', ');

    return `premium abstract visual identity artwork, vertical mobile poster, dominant palette ${dominant}, pure abstract geometric design, non-representational, ${GEOMETRY}, ${variant.structure}, ${variant.mood}, modular graphic system, stacked geometric layers, cropped oversized forms, framing devices, rhythmic composition, bold negative space, high contrast, clean focal area in upper center, visual complexity around edges, modern branding artwork, graphic poster design, contemporary visual identity, generative design system, 2d graphic design, minimal depth, no humans, no people, no portraits, no faces, no eyes, no bodies, no silhouettes, no clothing, no musicians, no performers, no photography, no album covers, no typography, no text, no logos, no icons`;
}

mkdirSync(OUT_DIR, { recursive: true });

for (const [family, palette] of Object.entries(FAMILIES)) {
    for (let variant = 0; variant < VARIANTS.length; variant++) {
        const file = `${OUT_DIR}/bg-${family}-${variant}.jpg`;

        if (existsSync(file)) {
            console.log('skip', file);
            continue;
        }

        const prompt = buildPrompt(palette, variant);
        const url = `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}?model=klein&width=1080&height=1920&nologo=true`;
        const response = await fetch(url, {
            headers: { Authorization: `Bearer ${KEY}` }
        });

        if (!response.ok) {
            console.error('failed', file, response.status, await response.text());
            process.exit(1);
        }

        const buffer = Buffer.from(await response.arrayBuffer());

        if (buffer[0] !== 0xff || buffer[1] !== 0xd8) {
            console.warn('not a JPEG:', file);
        }

        writeFileSync(file, buffer);
        console.log('saved', file, Math.round(buffer.length / 1024) + ' KB');
    }
}