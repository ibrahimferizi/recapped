import './access.css';
import {inject} from '@vercel/analytics';
import {injectSpeedInsights} from '@vercel/speed-insights';

import {initShowcase} from './showcase.js';
import {initModals} from './modals.js';
import {initAccess} from './access.js';
import {initSession} from './session.js';
import {initResultActions, resetResults} from './results.js';
import {startFlow, getYearlyTimeRange, retryLastFlow} from './flow.js';
import {choiceView, showView} from './ui.js';

inject();
injectSpeedInsights();

initShowcase();
initModals();
initAccess();
initResultActions();

document
    .getElementById('btn-alltime')
    .addEventListener('click', () => startFlow('long_term'));

document
    .getElementById('btn-yearly')
    .addEventListener('click', () => startFlow(getYearlyTimeRange()));

document
    .getElementById('btn-new-recap')
    .addEventListener('click', () => {
        resetResults();
        showView(choiceView);
    });

document
    .getElementById('btn-retry')
    .addEventListener('click', retryLastFlow);

document
    .getElementById('btn-error-back')
    .addEventListener('click', () => showView(choiceView));

initSession();