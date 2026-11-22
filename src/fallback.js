const FALLBACK_HUES = {red: 5, amber: 38, green: 150, blue: 205, purple: 295};
const STYLE_COUNT = 3;

export const FALLBACK_FAMILIES = [...Object.keys(FALLBACK_HUES), 'neutral'];
export const FALLBACK_STYLE_COUNT = STYLE_COUNT;

export function hexToHsl(hex) {
    const value = hex.replace('#', '');
    const r = parseInt(value.slice(0, 2), 16) / 255;
    const g = parseInt(value.slice(2, 4), 16) / 255;
    const b = parseInt(value.slice(4, 6), 16) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    const l = (max + min) / 2;
    let h = 0;

    if (delta !== 0) {
        if (max === r) h = ((g - b) / delta) % 6;
        else if (max === g) h = (b - r) / delta + 2;
        else h = (r - g) / delta + 4;
        h = (h * 60 + 360) % 360;
    }

    const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));

    return {h, s, l};
}

export function pickFallbackFamily(colors, variant) {
    const valid = colors.filter(color => /^#?[0-9a-f]{6}$/i.test(color));

    if (!valid.length) return 'neutral';

    const {h, s, l} = hexToHsl(valid[(variant * 2) % valid.length]);

    if (s < 0.18 || l < 0.1 || l > 0.92) return 'neutral';

    let best = 'red';
    let bestDistance = 361;

    for (const [name, hue] of Object.entries(FALLBACK_HUES)) {
        const diff = Math.abs(h - hue);
        const distance = Math.min(diff, 360 - diff);

        if (distance < bestDistance) {
            best = name;
            bestDistance = distance;
        }
    }

    return best;
}

export function fallbackImagePath(colors, variant) {
    const style = variant % STYLE_COUNT;
    const family = pickFallbackFamily(colors, style);

    return `/images/fallback/bg-${family}-${style}.jpg`;
}