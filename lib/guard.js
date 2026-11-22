export function createGuard({isAllowedOrigin, clientIp, getCookie, isRateLimited, sessionExists}) {
    return async function guard(req, res, options = {}) {
        const {method, ipLimit, session, sessionLimit} = options;

        if (!isAllowedOrigin(req)) {
            res.status(403).json({error: 'Forbidden'});
            return null;
        }

        if (method && req.method !== method) {
            res.status(405).json({error: 'Method not allowed'});
            return null;
        }

        if (ipLimit && await isRateLimited(`rate:${ipLimit.key}:${clientIp(req)}`, ipLimit.limit, ipLimit.windowSeconds)) {
            res.status(429).json({error: 'Too many requests, slow down'});
            return null;
        }

        let sessionId;

        if (session) {
            sessionId = getCookie(req, 'session_id');

            if (!sessionId || (session === 'active' && !(await sessionExists(sessionId)))) {
                res.status(401).json({error: 'Not logged in'});
                return null;
            }

            if (sessionLimit && await isRateLimited(`rate:${sessionLimit.key}:${sessionId}`, sessionLimit.limit, sessionLimit.windowSeconds)) {
                res.status(429).json({error: 'Too many requests, slow down'});
                return null;
            }
        }

        return {sessionId};
    };
}