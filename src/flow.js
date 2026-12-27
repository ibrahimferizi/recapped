import {checkLoggedIn} from './auth.js';
import {
    getTopArtists,
    getTopTracks,
    getTopGenre,
    extractColors,
    generateImages
} from './api.js';
import {generateCard, loadImage} from './canvas.js';
import {recordRecapCompletion} from './recap-analytics.js';
import {resetResults, showResults} from './results.js';
import {
    show,
    hide,
    choiceView,
    loadingView,
    resultsView,
    errorView,
    showView,
    setStep,
    resetLoadingSteps
} from './ui.js';

let lastTimeRange = null;

export function getYearlyTimeRange() {
    const month = new Date().getMonth();

    return month <= 2
        ? 'short_term'
        : 'medium_term';
}

class NoHistoryError extends Error {
}

function errorMessageFor(err) {
    if (err instanceof NoHistoryError) {
        return 'Spotify doesn’t have enough listening history for this period yet. Try the other period, or come back after listening a bit more.';
    }

    if (err.message?.includes('429')) {
        return 'Too many requests right now. Please wait a minute and try again.';
    }

    if (err instanceof TypeError) {
        return 'We couldn’t reach the server. Please check your internet connection and try again.';
    }

    if (err.message?.includes('Image generation failed')) {
        return 'We couldn’t generate the recap background. Please try again.';
    }

    return 'We couldn’t create your recap. Please try again.';
}

export async function startFlow(timeRange) {
    const recapId = crypto.randomUUID();
    lastTimeRange = timeRange;

    resetResults();
    resetLoadingSteps();

    showView(loadingView);

    try {
        setStep('step-artists', 'active');
        const topArtists = await getTopArtists(timeRange);
        setStep('step-artists', 'done');

        setStep('step-tracks', 'active');
        const topTracks = await getTopTracks(timeRange);
        setStep('step-tracks', 'done');

        if (!topArtists.items?.length || !topTracks.items?.length) {
            throw new NoHistoryError('No listening history for this period');
        }

        setStep('step-genre', 'active');
        const topGenre = await getTopGenre(topArtists.items);
        setStep('step-genre', 'done');

        setStep('step-colors', 'active');
        const colors = await extractColors(topTracks.items);
        setStep('step-colors', 'done');

        setStep('step-image', 'active');
        const imageUrls = generateImages(colors, topGenre);

        const backgrounds = await Promise.all(
            imageUrls.map(url => loadImage(url).catch(() => null))
        );

        setStep('step-image', 'done');
        setStep('step-card', 'active');

        const canvases = await Promise.all(
            backgrounds.map((background, index) =>
                generateCard(
                    background,
                    topArtists.items,
                    topTracks.items,
                    topGenre,
                    {colors, variant: index}
                )
            )
        );

        await showResults(canvases, timeRange);

        setStep('step-card', 'done');

        showView(resultsView);
        recordRecapCompletion(recapId);
    } catch (err) {
        console.error('Flow failed:', err);

        let loggedIn = true;

        try {
            loggedIn = await checkLoggedIn();
        } catch {
            loggedIn = true;
        }

        if (!loggedIn) {
            hide('screen-main');
            show('screen-connect');
            return;
        }

        document.getElementById('error-message').textContent = errorMessageFor(err);

        showView(errorView);
    }
}

export function retryLastFlow() {
    if (lastTimeRange) {
        startFlow(lastTimeRange);
    } else {
        showView(choiceView);
    }
}