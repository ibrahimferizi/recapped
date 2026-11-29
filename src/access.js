import {
    DEFAULT_CALLOUT,
    clearSaved,
    describeCallout,
    describeStatus,
    interpretRequest,
    interpretStatus,
    interpretVerify,
    isValidCode,
    isValidEmail,
    normalizeCode,
    normalizeEmail,
    readSaved,
    secondsLeft,
    writeSaved
} from './accessState.js';

const STEPS = ['access-checking', 'access-request', 'access-code', 'access-status'];
const RESEND_SECONDS = 60;

let email = '';
let resendUntil = 0;
let resendTimer = null;

const el = id => document.getElementById(id);

async function post(body) {
    try {
        const response = await fetch('/api/access', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(body)
        });

        return {status: response.status, data: await response.json().catch(() => ({}))};
    } catch {
        return {status: 0, data: {}};
    }
}

function setCallout({text, action}) {
    el('beta-callout-text').textContent = text;
    el('beta-callout-action').textContent = action;
}

function showError(id, message) {
    const box = el(id);

    box.textContent = message;
    box.classList.toggle('hidden', !message);
}

function setBusy(id, busy, label) {
    const button = el(id);

    button.disabled = busy;

    if (label) {
        button.querySelector('.access-submit-label').textContent = label;
    }
}

function showStep(name, focusId) {
    STEPS.forEach(step => el(step).classList.toggle('hidden', step !== name));

    if (focusId) {
        el(focusId)?.focus();
    }
}

function stopResendTimer() {
    clearInterval(resendTimer);
    resendTimer = null;
}

function renderResend() {
    const button = el('access-resend');
    const left = secondsLeft(resendUntil, Date.now());

    button.disabled = left > 0;
    button.textContent = left > 0 ? `Send a new code in ${left}s` : 'Send a new code';

    if (left === 0) {
        stopResendTimer();
    }
}

function startResendTimer(seconds) {
    resendUntil = Date.now() + seconds * 1000;
    stopResendTimer();
    renderResend();
    resendTimer = setInterval(renderResend, 1000);
}

function showRequest(prefill = '', message = '') {
    stopResendTimer();
    el('access-email').value = prefill;
    showError('access-request-error', message);
    showStep('access-request', prefill ? 'access-name' : 'access-email');
}

function showCodeStep(notice = '') {
    el('access-code-target').textContent = email;
    el('access-code-input').value = '';
    showError('access-code-error', notice);
    showStep('access-code', 'access-code-input');
}

function renderStatus(data) {
    const view = describeStatus(data, email);

    setCallout(describeCallout(data));
    const facts = el('access-facts');
    const lines = el('access-lines');

    el('access-status-title').textContent = view.title;

    facts.replaceChildren(...view.facts.map(({label, value}) => {
        const row = document.createElement('div');
        const name = document.createElement('span');
        const strong = document.createElement('strong');

        row.className = 'access-fact';
        name.textContent = label;
        strong.textContent = value;
        row.append(name, strong);

        return row;
    }));
    facts.classList.toggle('hidden', view.facts.length === 0);

    lines.replaceChildren(...view.lines.map(text => {
        const paragraph = document.createElement('p');

        paragraph.textContent = text;

        return paragraph;
    }));

    el('access-connect').classList.toggle('hidden', view.action !== 'connect');
    el('access-rejoin').classList.toggle('hidden', view.action !== 'rejoin');
    el('access-refresh').classList.toggle('hidden', view.action !== null);
    showError('access-status-error', '');
    showStep('access-status', 'access-status-title');
}

async function refreshStatus(saved) {
    showStep('access-checking');

    const result = interpretStatus(await post({action: 'status', email: saved.email, token: saved.token}));

    email = saved.email;

    if (result.kind === 'status') {
        renderStatus(result.data);
    } else if (result.kind === 'gone') {
        clearSaved(localStorage);
        setCallout(DEFAULT_CALLOUT);
        showRequest(saved.email);
    } else {
        el('access-status-title').textContent = 'We couldn’t check your place.';
        el('access-facts').classList.add('hidden');
        el('access-lines').replaceChildren();
        el('access-connect').classList.add('hidden');
        el('access-rejoin').classList.add('hidden');
        el('access-refresh').classList.remove('hidden');
        showError('access-status-error', result.message);
        showStep('access-status', 'access-status-title');
    }
}

async function sendCode() {
    const result = interpretRequest(await post({
        action: 'request',
        email,
        name: el('access-name').value
    }));

    if (result.kind === 'sent') {
        startResendTimer(RESEND_SECONDS);

        return {ok: true};
    }

    if (result.kind === 'cooldown') {
        startResendTimer(result.seconds);

        return {ok: true, notice: 'A code was sent a moment ago. Please check your inbox, including spam.'};
    }

    return {ok: false, message: result.message};
}

async function onRequestSubmit(event) {
    event.preventDefault();

    const typed = el('access-email').value;

    if (!isValidEmail(typed)) {
        showError('access-request-error', 'Please enter a valid email address.');

        return;
    }

    email = normalizeEmail(typed);
    showError('access-request-error', '');
    setBusy('access-send', true, 'Sending…');

    const outcome = await sendCode();

    setBusy('access-send', false, 'Send me a code');

    if (outcome.ok) {
        showCodeStep(outcome.notice);
    } else {
        showError('access-request-error', outcome.message);
    }
}

async function onResend() {
    setBusy('access-resend', true);
    showError('access-code-error', '');

    const outcome = await sendCode();

    if (outcome.ok) {
        showError('access-code-error', outcome.notice || 'A new code is on its way.');
    } else {
        showError('access-code-error', outcome.message);
        renderResend();
    }
}

async function onCodeSubmit(event) {
    event.preventDefault();

    const code = el('access-code-input').value;

    if (!isValidCode(code)) {
        showError('access-code-error', 'Please enter the 6-digit code from the email.');

        return;
    }

    showError('access-code-error', '');
    setBusy('access-verify', true, 'Checking…');

    const result = interpretVerify(await post({action: 'verify', email, code: normalizeCode(code)}));

    setBusy('access-verify', false, 'Continue');

    if (result.kind === 'joined') {
        if (result.data.token) {
            writeSaved(localStorage, {email, token: result.data.token});
        } else {
            clearSaved(localStorage);
        }

        stopResendTimer();
        renderStatus(result.data);

        return;
    }

    if (result.kind === 'expired' || result.kind === 'locked') {
        showRequest(email, result.message);

        return;
    }

    showError('access-code-error', result.message);
    el('access-code-input').select();
}

function connectNow() {
    el('beta-modal').classList.add('hidden');
    el('oauth').click();
}

function useDifferentEmail() {
    clearSaved(localStorage);
    setCallout(DEFAULT_CALLOUT);
    email = '';
    el('access-name').value = '';
    showRequest();
}

export function openAccess() {
    const saved = readSaved(localStorage);

    if (saved) {
        void refreshStatus(saved);
    } else if (!el('access-request').classList.contains('hidden') || email === '') {
        showRequest(el('access-email').value);
    }
}

export function initAccess() {
    el('access-request-form').addEventListener('submit', onRequestSubmit);
    el('access-code-form').addEventListener('submit', onCodeSubmit);
    el('access-resend').addEventListener('click', onResend);
    el('access-change-email').addEventListener('click', () => showRequest(email));
    el('access-connect').addEventListener('click', connectNow);
    el('access-rejoin').addEventListener('click', () => showRequest(email));
    el('access-refresh').addEventListener('click', () => {
        const saved = readSaved(localStorage);

        if (saved) {
            void refreshStatus(saved);
        } else {
            showRequest(email);
        }
    });
    el('access-forget').addEventListener('click', useDifferentEmail);

    return refreshCallout();
}

async function refreshCallout() {
    const saved = readSaved(localStorage);

    if (!saved) {
        return;
    }

    const result = interpretStatus(await post({action: 'status', email: saved.email, token: saved.token}));

    if (result.kind === 'status') {
        setCallout(describeCallout(result.data));
    } else if (result.kind === 'gone') {
        clearSaved(localStorage);
    }
}