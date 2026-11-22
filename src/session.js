import {
    connect,
    exchangeToken,
    consumeState,
    getSessionStatus,
    logout
} from './auth.js';
import {flushRecapCompletions} from './recap-analytics.js';
import {show, hide, choiceView, showView} from './ui.js';

function showLoginError(message, betaAccess = false) {
    document.getElementById('auth-error-message').textContent = message;
    document.getElementById('auth-beta-btn').classList.toggle('hidden', !betaAccess);
    show('screen-connect');
    show('auth-error');
}

function showGreeting(user) {
    const name = typeof user?.display_name === 'string'
        ? user.display_name.trim().slice(0, 30)
        : '';

    document.getElementById('choice-label').textContent = name
        ? `HELLO, ${name.toUpperCase()}!`
        : 'YOUR LISTENING';
}

async function checkSession() {
    try {
        const params = new URLSearchParams(window.location.search);
        const code = params.get('code');
        const authError = params.get('error');

        if (authError) {
            window.history.replaceState({}, document.title, '/');
            sessionStorage.removeItem('verifier');
            sessionStorage.removeItem('oauth_state');
            showLoginError(
                authError === 'access_denied'
                    ? 'Spotify access wasn’t granted. If you cancelled, you can try again. If your account isn’t in the beta yet, request access below.'
                    : 'Spotify couldn’t complete your login. Please try again.',
                authError === 'access_denied'
            );
            return;
        }

        if (code) {
            if (!consumeState(params.get('state'))) {
                window.history.replaceState({}, document.title, '/');
                sessionStorage.removeItem('verifier');
                showLoginError('We couldn’t verify the login attempt. Please try again.');
                return;
            }

            try {
                await exchangeToken(code);
            } catch (err) {
                console.error('Login failed:', err);
                showLoginError('We couldn’t finish connecting to Spotify. Please try again.');
                return;
            } finally {
                window.history.replaceState({}, document.title, '/');
            }
        }

        const {loggedIn, status, accessDenied, user} = await getSessionStatus();

        if (loggedIn) {
            showGreeting(user);
            void flushRecapCompletions();
            show('screen-main');
            showView(choiceView);
        } else if (accessDenied) {
            showLoginError('This Spotify account may not be on the beta list yet. Recapped runs in Spotify’s Development Mode, which limits who can connect. Tap “Request beta access” below to see how to get added.', true);
        } else if (code || status !== 401) {
            showLoginError(status === 429
                ? 'Too many login checks right now. Please wait a minute and try again.'
                : 'We couldn’t verify your Spotify connection. Please try again.');
        } else {
            show('screen-connect');
        }
    } catch (err) {
        console.error('Session check failed:', err);
        showLoginError('We couldn’t check your Spotify connection. Please check your internet connection and try again.');
    } finally {
        hide('screen-auth-loading');
    }
}

export function initSession() {
    document.getElementById('btn-logout').addEventListener('click', async () => {
        await logout();

        hide('screen-main');
        show('screen-connect');

        showView(choiceView);
    });

    document.getElementById('oauth').addEventListener('click', async () => {
        hide('auth-error');

        try {
            await connect();
        } catch {
            showLoginError('We couldn’t start the Spotify login. Please try again.');
        }
    });

    return checkSession();
}