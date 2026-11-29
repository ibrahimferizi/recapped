import {openAccess} from './access.js';

export function initModals() {
    const betaModal = document.getElementById('beta-modal');
    const aboutModal = document.getElementById('about-modal');

    const openBetaModal = () => {
        betaModal.classList.remove('hidden');
        openAccess();
    };
    const closeBetaModal = () => betaModal.classList.add('hidden');
    const openAboutModal = () => aboutModal.classList.remove('hidden');
    const closeAboutModal = () => aboutModal.classList.add('hidden');

    document.getElementById('beta-info-btn').addEventListener('click', openBetaModal);
    document.getElementById('auth-beta-btn').addEventListener('click', openBetaModal);
    document.getElementById('beta-modal-close').addEventListener('click', closeBetaModal);
    document.getElementById('beta-modal-x').addEventListener('click', closeBetaModal);

    document.querySelectorAll('.about-trigger').forEach(button => {
        button.addEventListener('click', openAboutModal);
    });
    document.getElementById('about-modal-close').addEventListener('click', closeAboutModal);
    document.getElementById('about-modal-x').addEventListener('click', closeAboutModal);

    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') {
            return;
        }

        closeBetaModal();
        closeAboutModal();
    });
}