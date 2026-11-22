import {show, hide} from './ui.js';

let selectedIndex = null;
let currentCanvases = [];
let shareFiles = [];
let fileName = 'recapped.jpg';

const canShareFiles = (() => {
    if (!navigator.share || !navigator.canShare) {
        return false;
    }

    try {
        return navigator.canShare({
            files: [new File([''], 'recapped.jpg', {type: 'image/jpeg'})]
        });
    } catch {
        return false;
    }
})();

function canvasToFile(canvas, name) {
    return new Promise(resolve => {
        canvas.toBlob(blob => {
            resolve(blob ? new File([blob], name, {type: 'image/jpeg'}) : null);
        }, 'image/jpeg', 0.95);
    });
}

export function resetResults() {
    selectedIndex = null;
    currentCanvases = [];
    shareFiles = [];

    document.querySelectorAll('.card-wrapper').forEach(wrapper => {
        wrapper.classList.remove('selected');

        const canvas = wrapper.querySelector('.result-canvas');

        if (canvas) {
            canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
        }
    });

    hide('btn-download');
    hide('btn-share');

    document.getElementById('selection-status').textContent =
        'Select a recap to download it.';
}

function selectCard(index) {
    selectedIndex = index;

    document.querySelectorAll('.card-wrapper').forEach(wrapper => {
        wrapper.classList.remove('selected');
    });

    document.getElementById(`card-${index}`).classList.add('selected');

    document.getElementById('selection-status').textContent =
        `Recap ${index + 1} selected.`;

    show('btn-download');

    if (canShareFiles) {
        show('btn-share');
    }
}

export async function showResults(canvases, timeRange) {
    currentCanvases = canvases;
    fileName = `recapped-${timeRange === 'long_term' ? 'alltime' : 'thisyear'}.jpg`;

    if (canShareFiles) {
        shareFiles = await Promise.all(
            canvases.map(canvas => canvasToFile(canvas, fileName))
        );
    }

    canvases.forEach((canvas, index) => {
        const wrapper = document.getElementById(`card-${index}`);
        const displayCanvas = wrapper.querySelector('.result-canvas');

        displayCanvas.width = 1080;
        displayCanvas.height = 1920;

        const ctx = displayCanvas.getContext('2d');

        ctx.clearRect(0, 0, displayCanvas.width, displayCanvas.height);
        ctx.drawImage(canvas, 0, 0);

        wrapper.onclick = () => selectCard(index);

        wrapper.onkeydown = event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                selectCard(index);
            }
        };
    });
}

export function initResultActions() {
    document.getElementById('btn-download').addEventListener('click', () => {
        if (selectedIndex === null) {
            return;
        }

        const link = document.createElement('a');

        link.download = fileName;
        link.href = currentCanvases[selectedIndex].toDataURL('image/jpeg', 0.95);
        link.click();
    });

    document.getElementById('btn-share').addEventListener('click', async () => {
        const file = shareFiles[selectedIndex];

        if (selectedIndex === null || !file) {
            return;
        }

        try {
            await navigator.share({
                files: [file],
                title: 'My Recapped',
                text: 'My listening recap, made with Recapped: https://recapped-music.vercel.app'
            });
        } catch (error) {
            if (error?.name === 'AbortError') {
                return;
            }

            document.getElementById('selection-status').textContent =
                'Sharing isn’t available here. Use Download instead.';
        }
    });
}