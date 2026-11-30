import {planBatch, reconcile} from './queue.js';
import {endOfDay, formatInZone} from './time.js';

const DEFAULT_HINT = 'Check the Vercel function logs for details.';
const REAUTH_HINT = 'Open the dashboard in a private window, copy a fresh refresh_token from the token response, close the window and run the seed script again.';
const HINTS = {
    CONFIG: 'Set ACCESS_PROTECTED_EMAILS in the Vercel environment variables and redeploy.',
    INVALID_GRANT: REAUTH_HINT,
    NO_TOKEN: REAUTH_HINT,
    TOKEN_SAVE_FAILED: `The rotated token could not be saved, so the old one no longer works. ${REAUTH_HINT}`,
    NETWORK: 'Spotify could not be reached. The next run will try again.',
    REFRESH_FAILED: 'Spotify could not be reached. The next run will try again.',
    HTTP: 'The dashboard answered in a way we did not expect and may have changed. Check the Vercel function logs.',
    BAD_RESPONSE: 'The dashboard answered in a way we did not expect and may have changed. Check the Vercel function logs.'
};

export class BatchError extends Error {
    constructor(code, message) {
        super(message);
        this.name = 'BatchError';
        this.code = code;
    }
}

function welcomeText({email, today, appUrl}) {
    return [
        `Your Recapped access is guaranteed until ${formatInZone(endOfDay(today))}. If nobody is waiting you may keep it for longer, but it can end on any day after that.`,
        '',
        `Go to ${appUrl} and log in with Spotify. Use the Spotify account that has this email address (${email}), otherwise it will not work.`,
        '',
        'When your day is over you are welcome to request another one.',
        ''
    ].join('\n');
}

export function createBatchRunner({
                                      store,
                                      dash,
                                      mailer,
                                      protectedEmails,
                                      alertEmail,
                                      appUrl = 'https://recapped-music.vercel.app',
                                      now = () => new Date(),
                                      log = console.log
                                  }) {
    async function alert(lines) {
        if (!alertEmail) {
            log(JSON.stringify({event: 'batch_alert_skipped', version: 1, reason: 'NO_ALERT_EMAIL'}));

            return;
        }

        try {
            await mailer.send({
                to: alertEmail,
                subject: 'Recapped: the daily batch needs attention',
                text: `${lines.join('\n\n')}\n\nTime: ${formatInZone(now())}\n`
            });
        } catch (error) {
            log(JSON.stringify({event: 'batch_alert_failed', version: 1, code: error.code || 'ERROR'}));
        }
    }

    async function execute() {
        if (!protectedEmails.length) {
            throw new BatchError('CONFIG', 'No protected emails are configured');
        }

        const current = now();
        const capacity = await store.capacity();
        const {active, queue} = await store.snapshot();
        const budget = await store.addBudget();
        const plan = planBatch({now: current, capacity, active, queue, maxAdds: budget});
        const today = plan.today;
        const kept = active.filter(user => user.startDay >= today);
        const expired = active.filter(user => user.startDay < today);

        const result = await dash.withSession(async api => {
            const before = await api.list();
            const {missing} = reconcile({dashboard: before, active: kept, protectedEmails});
            const gone = reconcile({
                dashboard: before,
                active: expired,
                protectedEmails
            }).missing.map(user => user.email);
            const outcome = await api.apply({remove: plan.remove, add: [...missing, ...plan.add]});

            await recordCreated(outcome.created);

            await store.settle({today, removed: [...outcome.removed, ...gone], added: outcome.added});

            return outcome;
        });

        const after = await store.snapshot();
        const check = reconcile({dashboard: result.after, active: after.active, protectedEmails});
        const admitted = plan.add.filter(user => result.added.includes(user.email));
        const mailFailures = [];

        for (const user of admitted) {
            try {
                await mailer.send({
                    to: user.email,
                    subject: 'You are in: Recapped access is open today',
                    text: welcomeText({email: user.email, today, appUrl})
                });
            } catch (error) {
                mailFailures.push({email: user.email, code: error.code || 'ERROR'});
            }
        }

        let purged = [];

        try {
            purged = await store.purge({today});
        } catch (error) {
            log(JSON.stringify({event: 'batch_purge_failed', version: 1, code: error.code || error.name}));
        }

        const problems = [];

        if (result.failed.length) {
            problems.push(`These dashboard changes failed and will be retried at the next run: ${result.failed.map(item => `${item.op} ${item.email} (${item.code}${item.status ? ` ${item.status}` : ''}${item.detail ? `: ${item.detail}` : ''})`).join(', ')}.`);
        }

        if (check.unexpected.length) {
            problems.push(`These users are on the dashboard but not in the queue state. They were left untouched: ${check.unexpected.map(user => user.email).join(', ')}.`);
        }

        if (check.missing.length) {
            problems.push(`These people are marked active but are missing from the dashboard: ${check.missing.map(user => user.email).join(', ')}.`);
        }

        if (mailFailures.length) {
            problems.push(`The access email could not be sent to: ${mailFailures.map(item => `${item.email} (${item.code})`).join(', ')}.`);
        }

        if (problems.length) {
            await alert(problems);
        }

        const summary = {
            today,
            capacity,
            removed: result.removed.length,
            added: admitted.length,
            deferred: result.deferred.length,
            budget,
            failed: result.failed.length,
            waiting: after.queue.length,
            mailed: admitted.length - mailFailures.length,
            mailFailed: mailFailures.length,
            unexpected: check.unexpected.length,
            missing: check.missing.length,
            purged: purged.length,
            alerted: problems.length > 0
        };

        log(JSON.stringify({event: 'batch_done', version: 1, ...summary}));

        return summary;
    }

    async function recordCreated(created) {
        try {
            await store.recordAdds(created.length);
        } catch (error) {
            log(JSON.stringify({event: 'batch_adds_record_failed', version: 1, code: error.code || error.name}));
        }
    }

    async function record(entry) {
        try {
            await store.recordRun(entry);
        } catch (error) {
            log(JSON.stringify({event: 'batch_record_failed', version: 1, code: error.code || error.name}));
        }
    }

    async function run() {
        try {
            const summary = await execute();

            await record({ok: true, ...summary});

            return summary;
        } catch (error) {
            if (error.code === 'LOCKED') {
                log(JSON.stringify({event: 'batch_skipped', version: 1, reason: 'LOCKED'}));

                return {skipped: true};
            }

            log(JSON.stringify({event: 'batch_failed', version: 1, code: error.code || error.name}));
            await alert([`The daily batch failed with ${error.code || error.name}: ${error.message}`, HINTS[error.code] || DEFAULT_HINT]);
            await record({ok: false, error: error.code || error.name});

            throw error;
        }
    }

    return {run};
}