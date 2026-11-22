export const IMAGE_MODEL = 'klein';

const DEFAULT_GEOMETRY = 'modular composition, layered geometry, rhythmic patterns';

const GENRE_GEOMETRY = {
    'hip-hop': 'bold asymmetry, oversized blocks, layered frames, sharp angles',
    'rap': 'bold asymmetry, oversized blocks, layered frames, sharp angles',
    'pop': 'playful geometry, bright rhythm, rounded forms',
    'indie': 'experimental layouts, collage-like structure, asymmetry',
    'electronic': 'repeating patterns, digital architecture, geometric motion',
    'rock': 'angular structures, diagonal tension, strong contrast',
    'metal': 'dense geometry, dramatic contrast, heavy visual weight',
    'classical': 'balanced symmetry, elegant structure, refined geometry',
    'jazz': 'flowing curves, rhythmic repetition, expressive structure'
};

const VARIANTS = [
    {
        picks: [0, 1, 2],
        structure: 'repeating modular forms, offset frames, geometric rhythm, stacked geometric layers, cropped oversized forms, framing devices',
        mood: 'dark dominant composition, strong contrast, concentrated highlights'
    },
    {
        picks: [2, 3, 1],
        structure: 'large overlapping circles, sweeping arcs, concentric rings, soft curved geometry, no rectangles',
        mood: 'light off-white paper background, palette used for the shapes, airy negative space'
    },
    {
        picks: [4, 1, 0],
        structure: 'sharp diagonal shards, angular triangles, layered slanted planes, dynamic tension, no rectangles',
        mood: 'full-bleed saturated color fields with tonal gradients, bold high energy composition'
    }
];

export const VARIANT_COUNT = VARIANTS.length;

export function buildPrompt(colors, genre, variantIndex) {
    const palette = [...new Set(colors)];

    while (palette.length < 5) {
        palette.push(palette[palette.length - 1]);
    }

    const variant = VARIANTS[variantIndex];
    const genreKey = genre.toLowerCase();
    const geometry = variantIndex === 0
        ? `${Object.hasOwn(GENRE_GEOMETRY, genreKey) ? GENRE_GEOMETRY[genreKey] : DEFAULT_GEOMETRY}, `
        : '';
    const dominant = variant.picks.map(i => palette[i]).join(', ');

    return `premium abstract visual identity artwork, vertical mobile poster, dominant palette ${dominant}, pure abstract geometric design, non-representational, ${geometry}${variant.structure}, ${variant.mood}, bold negative space, high contrast, clean focal area in upper center, visual complexity around edges, modern branding artwork, graphic poster design, contemporary visual identity, generative design system, 2d graphic design, minimal depth, no humans, no people, no portraits, no faces, no eyes, no bodies, no silhouettes, no clothing, no musicians, no performers, no photography, no album covers, no typography, no text, no logos, no icons`;
}

export function buildImageUrl(prompt) {
    return `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}?model=${IMAGE_MODEL}&width=1080&height=1920&nologo=true`;
}