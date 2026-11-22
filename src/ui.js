export function show(id) {
    document.getElementById(id)?.classList.remove('hidden');
}

export function hide(id) {
    document.getElementById(id)?.classList.add('hidden');
}

export const choiceView = document.getElementById('recap-choice');
export const loadingView = document.getElementById('recap-loading');
export const resultsView = document.getElementById('recap-results');
export const errorView = document.getElementById('recap-error');

const views = [choiceView, loadingView, resultsView, errorView];

export function showView(view) {
    views.forEach(element => {
        element.classList.add('hidden');
    });

    view.classList.remove('hidden');
}

const stepIds = [
    'step-artists',
    'step-tracks',
    'step-genre',
    'step-colors',
    'step-image',
    'step-card'
];

export function setStep(id, state) {
    const element = document.getElementById(id);

    if (!element) return;

    element.classList.remove('done', 'active');
    element.classList.add(state);
}

export function resetLoadingSteps() {
    stepIds.forEach(id => {
        document.getElementById(id)?.classList.remove('done', 'active');
    });
}