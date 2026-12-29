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

module.exports = { sameText, hmac, validWebhook, pushedRepo };
