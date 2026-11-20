export async function generateCard(backgroundUrl, topArtists, topTracks, topGenre, fallback = null, appName = 'recapped', appUrl = 'recapped-music.vercel.app') {
    const W = 1080;
    const H = 1920;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    try {
        await drawImage(ctx, backgroundUrl, 0, 0, W, H);
    } catch (err) {
        if (!fallback) throw err;

        try {
            await drawStaticFallback(ctx, W, H, fallback);
        } catch {
            drawFallbackBackground(ctx, W, H, fallback.colors, fallback.variant);
        }
    }

    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fillRect(0, 0, W, H);

    await drawImage(ctx, topArtists[0].images[0].url, 190, 80, 700, 700);

    drawText(ctx, W, topArtists, topTracks, topGenre, appName, appUrl);

    return canvas;
}

const FALLBACK_HUES = { red: 5, amber: 38, green: 150, blue: 205, purple: 295 };

function hexToHsl(hex) {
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

    return { h, s, l };
}

function pickFallbackFamily(colors, variant) {
    const valid = colors.filter(color => /^#?[0-9a-f]{6}$/i.test(color));

    if (!valid.length) return 'neutral';

    const { h, s, l } = hexToHsl(valid[(variant * 2) % valid.length]);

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

async function drawStaticFallback(ctx, W, H, fallback) {
    const style = fallback.variant % 3;
    const family = pickFallbackFamily(fallback.colors, style);

    await drawImage(ctx, `/images/fallback/bg-${family}-${style}.jpg`, 0, 0, W, H);
}

function hashString(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

function seededRandom(seed) {
    let state = seed;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function drawFallbackBackground(ctx, W, H, colors, variant) {
    const palette = colors.length ? colors : ['#1db954'];
    const pick = index => palette[index % palette.length];
    const style = variant % 3;
    const rand = seededRandom(hashString(`${palette.join(',')}:${style}`));

    ctx.save();
    ctx.lineJoin = 'round';

    if (style === 0) {
        ctx.fillStyle = '#0d0d0d';
        ctx.fillRect(0, 0, W, H);

        for (let i = 0; i < 9; i++) {
            const w = 260 + rand() * 520;
            const h = 260 + rand() * 640;
            const x = rand() * W - w / 2;
            const y = rand() * H - h / 2;

            ctx.globalAlpha = 0.55 + rand() * 0.4;
            ctx.fillStyle = pick(i);
            ctx.fillRect(x, y, w, h);

            ctx.globalAlpha = 0.9;
            ctx.strokeStyle = pick(i + 1);
            ctx.lineWidth = 6;
            ctx.strokeRect(x + 36, y + 36, w, h);
        }
    } else if (style === 1) {
        const gradient = ctx.createLinearGradient(0, 0, W, H);
        gradient.addColorStop(0, pick(0));
        gradient.addColorStop(1, pick(2));
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, W, H);

        ctx.lineCap = 'round';

        for (let i = 0; i < 7; i++) {
            ctx.globalAlpha = 0.5 + rand() * 0.35;
            ctx.strokeStyle = pick(i + 1);
            ctx.lineWidth = 80 + rand() * 200;
            ctx.beginPath();
            ctx.moveTo(-100, rand() * H);
            ctx.bezierCurveTo(W * 0.3, rand() * H, W * 0.7, rand() * H, W + 100, rand() * H);
            ctx.stroke();
        }
    } else {
        ctx.fillStyle = pick(0);
        ctx.fillRect(0, 0, W, H);

        for (let i = 0; i < 6; i++) {
            const cx = rand() * W;
            const cy = rand() * H;
            const radius = 160 + rand() * 420;

            ctx.globalAlpha = 0.8;
            ctx.fillStyle = pick(i + 1);
            ctx.beginPath();
            ctx.arc(cx, cy, radius, 0, Math.PI * 2);
            ctx.fill();

            ctx.globalAlpha = 0.3;
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 4;

            for (let ring = 1; ring <= 3; ring++) {
                ctx.beginPath();
                ctx.arc(cx, cy, radius + ring * 44, 0, Math.PI * 2);
                ctx.stroke();
            }
        }
    }

    ctx.restore();
}

async function drawImage(ctx, url, x, y, w, h) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            ctx.drawImage(img, x, y, w, h);
            resolve();
        };
        img.onerror = (e) => {
            console.error('Failed to load image:', url, e);
            reject(e);
        };
        img.src = url;
    });
}

function drawText(ctx, W, topArtists, topTracks, topGenre, appName, appUrl) {
    const col1 = 80;
    const col2 = W / 2 + 40;

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 64px Helvetica Neue, Helvetica, Arial, sans-serif';
    ctx.fillText('Top Artists', col1, 880);
    ctx.fillText('Top Songs', col2, 880);

    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(col1, 910);
    ctx.lineTo(W - 80, 910);
    ctx.stroke();

    ctx.font = '44px Helvetica Neue, Helvetica, Arial, sans-serif';
    topArtists.slice(0, 5).forEach((artist, i) => {
        const name = artist.name.length > 16 ? artist.name.slice(0, 16) + '…' : artist.name;
        ctx.fillText(`${i + 1}.  ${name}`, col1, 980 + i * 80);
    });

    topTracks.slice(0, 5).forEach((track, i) => {
        const name = track.name.length > 16 ? track.name.slice(0, 16) + '…' : track.name;
        ctx.fillText(`${i + 1}.  ${name}`, col2, 980 + i * 80);
    });

    ctx.beginPath();
    ctx.moveTo(col1, 1390);
    ctx.lineTo(W - 80, 1390);
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 56px Helvetica Neue, Helvetica, Arial, sans-serif';
    ctx.fillText('Top Genre', col1, 1470);
    ctx.font = 'bold 100px Helvetica Neue, Helvetica, Arial, sans-serif';
    ctx.fillText(topGenre.toUpperCase(), col1, 1590);

    ctx.font = '40px Helvetica Neue, Helvetica, Arial, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(appName, col1, 1820);
    ctx.font = '36px Helvetica Neue, Helvetica, Arial, sans-serif';
    ctx.fillText(appUrl, col1, 1870);
}