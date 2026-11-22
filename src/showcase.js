const SHOWCASE_INTERVAL = 3000;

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
    }
];

export function initShowcase() {
    let showcaseIndex = 0;
    let showcaseAnimating = false;
    let showcaseInterval = null;

    const showcaseImage = document.getElementById('showcase-image');
    const showcaseName = document.getElementById('showcase-name');
    const showcaseCaption = document.getElementById('showcase-caption');
    const showcaseCounter = document.getElementById('showcase-counter');
    const showcaseDots = document.getElementById('showcase-dots');

    const showcaseCard = document.querySelector('.showcase-card');
    const showcaseSection = document.querySelector('.showcase');

    const showcasePrev = document.getElementById('showcase-prev');
    const showcaseNext = document.getElementById('showcase-next');

    function updateShowcaseContent() {
        const recap = showcaseRecaps[showcaseIndex];

        showcaseImage.src = recap.image;
        showcaseName.textContent = recap.name;
        showcaseCaption.textContent = recap.caption;

        showcaseCounter.textContent =
            `${String(showcaseIndex + 1).padStart(2, '0')} / ${String(showcaseRecaps.length).padStart(2, '0')}`;

        showcaseDots.innerHTML = '';

        showcaseRecaps.forEach((_, index) => {
            const dot = document.createElement('button');

            dot.className = `showcase-dot ${index === showcaseIndex ? 'active' : ''}`;
            dot.setAttribute('aria-label', `Show recap ${index + 1}`);

            dot.addEventListener('click', () => {
                if (index === showcaseIndex) return;

                changeShowcase(index);
                restartShowcaseAutoplay();
            });

            showcaseDots.appendChild(dot);
        });
    }

    function changeShowcase(nextIndex) {
        if (showcaseAnimating || nextIndex === showcaseIndex) {
            return;
        }

        showcaseAnimating = true;

        showcaseCard.classList.remove('is-entering');
        showcaseCard.classList.add('is-leaving');

        setTimeout(() => {
            showcaseIndex = nextIndex;

            updateShowcaseContent();

            showcaseCard.classList.remove('is-leaving');

            void showcaseCard.offsetWidth;

            showcaseCard.classList.add('is-entering');

            setTimeout(() => {
                showcaseCard.classList.remove('is-entering');
                showcaseAnimating = false;
            }, 420);
        }, 280);
    }

    function nextShowcase() {
        changeShowcase((showcaseIndex + 1) % showcaseRecaps.length);
    }

    function previousShowcase() {
        changeShowcase((showcaseIndex - 1 + showcaseRecaps.length) % showcaseRecaps.length);
    }

    function startShowcaseAutoplay() {
        stopShowcaseAutoplay();

        showcaseInterval = setInterval(nextShowcase, SHOWCASE_INTERVAL);
    }

    function stopShowcaseAutoplay() {
        if (!showcaseInterval) return;

        clearInterval(showcaseInterval);
        showcaseInterval = null;
    }

    function restartShowcaseAutoplay() {
        stopShowcaseAutoplay();
        startShowcaseAutoplay();
    }

    showcasePrev.addEventListener('click', () => {
        previousShowcase();
        restartShowcaseAutoplay();
    });

    showcaseNext.addEventListener('click', () => {
        nextShowcase();
        restartShowcaseAutoplay();
    });

    showcaseSection.addEventListener('mouseenter', stopShowcaseAutoplay);
    showcaseSection.addEventListener('mouseleave', startShowcaseAutoplay);

    updateShowcaseContent();
    startShowcaseAutoplay();
}