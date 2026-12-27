const SHOWCASE_INTERVAL = 4000;
const SLOTS = ['left', 'center', 'right'];

const showcaseRecaps = [
    {
        image: '/images/showcase/recap-1.jpg',
        name: 'I.',
        caption: 'Wow!'
    },
    {
        image: '/images/showcase/recap-2.jpg',
        name: 'E.',
        caption: 'How is Lana not #1 ?'
    },
    {
        image: '/images/showcase/recap-3.jpg',
        name: 'P.',
        caption: 'Genuinely impressed!'
    },
    {
        image: '/images/showcase/recap-4.jpg',
        name: 'D.',
        caption: 'I like it.'
    },
    {
        image: '/images/showcase/recap-5.jpg',
        name: 'K.',
        caption: 'Sensational!'
    }
];

export function initShowcase() {
    const section = document.getElementById('showcase');
    const stage = document.getElementById('showcase-stage');
    const info = document.getElementById('showcase-info');
    const nameLabel = document.getElementById('showcase-name');
    const captionLabel = document.getElementById('showcase-caption');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const count = showcaseRecaps.length;

    let centerIndex = 2;
    let interval = null;
    let captionTimer = null;

    const posters = showcaseRecaps.map(({image, name}) => {
        const poster = document.createElement('img');

        poster.className = 'showcase-poster';
        poster.src = image;
        poster.alt = `Recap made by ${name}`;
        stage.appendChild(poster);

        return poster;
    });

    function slotFor(index, hiddenSlot) {
        return SLOTS[(index - centerIndex + 1 + count) % count] ?? hiddenSlot;
    }

    function place(hiddenSlot) {
        posters.forEach((poster, index) => {
            const slot = slotFor(index, hiddenSlot);

            poster.dataset.slot = slot;
            poster.setAttribute('aria-hidden', String(!SLOTS.includes(slot)));
        });
    }

    function placeHiddenInstantly(slot) {
        const hidden = posters.filter((_, index) => !slotFor(index));

        hidden.forEach(poster => {
            poster.style.transition = 'none';
            poster.dataset.slot = slot;
        });

        void stage.offsetWidth;

        hidden.forEach(poster => {
            poster.style.transition = '';
        });
    }

    function showCaption() {
        const {name, caption} = showcaseRecaps[centerIndex];

        captionLabel.textContent = `“${caption}”`;
        nameLabel.textContent = `${name}, from the community`;
        info.classList.remove('is-changing');
    }

    function move(step) {
        placeHiddenInstantly(step > 0 ? 'after' : 'before');
        centerIndex = (centerIndex + step + count) % count;
        place(step > 0 ? 'before' : 'after');

        clearTimeout(captionTimer);
        info.classList.add('is-changing');
        captionTimer = setTimeout(showCaption, 300);
    }

    function stopAutoplay() {
        clearInterval(interval);
        interval = null;
    }

    function startAutoplay() {
        stopAutoplay();

        if (reducedMotion.matches || section.matches(':hover') || section.querySelector(':focus-visible')) {
            return;
        }

        interval = setInterval(() => {
            if (!document.hidden && section.offsetParent) {
                move(1);
            }
        }, SHOWCASE_INTERVAL);
    }

    function moveByHand(step) {
        move(step);
        startAutoplay();
    }

    document.getElementById('showcase-prev').addEventListener('click', () => moveByHand(-1));
    document.getElementById('showcase-next').addEventListener('click', () => moveByHand(1));

    section.addEventListener('mouseenter', stopAutoplay);
    section.addEventListener('mouseleave', startAutoplay);
    section.addEventListener('focusin', startAutoplay);
    section.addEventListener('focusout', () => setTimeout(startAutoplay));
    reducedMotion.addEventListener('change', startAutoplay);

    place('after');
    showCaption();
    startAutoplay();
}
