import {fallbackImagePath} from './fallback.js';

const FONT_FAMILY = 'Helvetica Neue, Helvetica, Arial, sans-serif';
const GENRE_MAX_SIZE = 100;
const GENRE_MIN_SIZE = 56;

export async function generateCard(background, topArtists, topTracks, topGenre, fallback = null, appName = 'recapped', appUrl = 'recapped-music.vercel.app') {
    const W = 1080;
    const H = 1920;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    if (background) {
        ctx.drawImage(background, 0, 0, W, H);
    } else if (fallback) {
        await drawStaticFallback(ctx, W, H, fallback);
    } else {
        throw new Error('No background available');
    }

    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fillRect(0, 0, W, H);

    const artistPhoto = topArtists[0]?.images?.[0]?.url;

    if (artistPhoto) {
        await drawImage(ctx, artistPhoto, 190, 80, 700, 700);
    }

    drawText(ctx, W, topArtists, topTracks, topGenre, appName, appUrl);

    return canvas;
}

async function drawStaticFallback(ctx, W, H, fallback) {
    await drawImage(ctx, fallbackImagePath(fallback.colors, fallback.variant), 0, 0, W, H);
}

export function loadImage(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();

        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = event => {
            console.error('Failed to load image:', url, event);
            reject(new Error('Failed to load image'));
        };
        img.src = url;
    });
}

async function drawImage(ctx, url, x, y, w, h) {
    ctx.drawImage(await loadImage(url), x, y, w, h);
}

function truncateToWidth(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) {
        return text;
    }

    const characters = Array.from(text);

    while (characters.length && ctx.measureText(`${characters.join('').trimEnd()}…`).width > maxWidth) {
        characters.pop();
    }

    return `${characters.join('').trimEnd()}…`;
}

function drawGenre(ctx, genre, x, y, maxWidth) {
    let size = GENRE_MAX_SIZE;

    ctx.font = `bold ${size}px ${FONT_FAMILY}`;

    while (size > GENRE_MIN_SIZE && ctx.measureText(genre).width > maxWidth) {
        size -= 2;
        ctx.font = `bold ${size}px ${FONT_FAMILY}`;
    }

    ctx.fillText(truncateToWidth(ctx, genre, maxWidth), x, y);
}

function drawText(ctx, W, topArtists, topTracks, topGenre, appName, appUrl) {
    const col1 = 80;
    const col2 = W / 2 + 40;
    const right = W - 80;
    const col1Width = col2 - col1 - 30;
    const col2Width = right - col2;

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `bold 64px ${FONT_FAMILY}`;
    ctx.fillText('Top Artists', col1, 880);
    ctx.fillText('Top Songs', col2, 880);

    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(col1, 910);
    ctx.lineTo(right, 910);
    ctx.stroke();

    ctx.font = `44px ${FONT_FAMILY}`;
    topArtists.slice(0, 5).forEach((artist, i) => {
        ctx.fillText(truncateToWidth(ctx, `${i + 1}.  ${artist.name}`, col1Width), col1, 980 + i * 80);
    });

    topTracks.slice(0, 5).forEach((track, i) => {
        ctx.fillText(truncateToWidth(ctx, `${i + 1}.  ${track.name}`, col2Width), col2, 980 + i * 80);
    });

    ctx.beginPath();
    ctx.moveTo(col1, 1390);
    ctx.lineTo(right, 1390);
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `bold 56px ${FONT_FAMILY}`;
    ctx.fillText('Top Genre', col1, 1470);
    drawGenre(ctx, topGenre.toUpperCase(), col1, 1590, right - col1);

    ctx.font = `40px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(appName, col1, 1820);
    ctx.font = `36px ${FONT_FAMILY}`;
    ctx.fillText(appUrl, col1, 1870);
}