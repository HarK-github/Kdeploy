const crypto = require('crypto');

// Compares without stopping at the first difference, so the time taken doesn't reveal the answer.
function sameText(a, b) {
    const [x, y] = [Buffer.from(String(a)), Buffer.from(String(b))];
    return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest('hex');

// GitHub signs the exact bytes it sends. Parsing and re-encoding the JSON would change them.
function validWebhook(secret, rawBody, signature) {
    return Buffer.isBuffer(rawBody) && sameText(`sha256=${hmac(secret, rawBody)}`, signature);
}

// The addresses to deploy for this push, or none if it wasn't to the default branch.
function pushedRepo({ ref, repository }) {
    if (!repository || ref !== `refs/heads/${repository.default_branch}`) return [];
    return [repository.clone_url, repository.html_url, `${repository.html_url}/`];
}

// A session is "<login>.<expires>.<signature>". Nothing is stored: without the key nobody can make or change one.
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;

function createSession(key, login, now = Date.now()) {
    const value = `${login}.${now + SESSION_MS}`;
    return `${value}.${hmac(key, `session:${value}`)}`;
}

function readSession(key, session, now = Date.now()) {
    const [login, expires, signature] = String(session).split('.');
    if (!sameText(hmac(key, `session:${login}.${expires}`), signature) || Number(expires) < now) return null;
    return login;
}

function readCookie(req, name) {
    const cookies = (req.headers.cookie || '').split('; ');
    return cookies.find((cookie) => cookie.startsWith(`${name}=`))?.slice(name.length + 1);
}

// GitHub gave the browser a one-time code. Swap it for a token and ask whose it is.
async function fetchLogin(clientId, clientSecret, code) {
    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
    });
    const { access_token: token, error } = await tokenRes.json();
    if (!token) throw new Error(`GitHub gave no token: ${error}`);
    const userRes = await fetch('https://api.github.com/user', {
        headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'kdeploy' },
    });
    if (!userRes.ok) throw new Error(`GitHub answered ${userRes.status}`);
    return (await userRes.json()).login;
}

module.exports = { sameText, validWebhook, pushedRepo, SESSION_MS, createSession, readSession, readCookie, fetchLogin };
