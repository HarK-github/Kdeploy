// fetch for functions. A function runs on our network, so without these checks it could ask our server
// to open private addresses (SSRF): Kdeploy's storage, the router, or a cloud provider's metadata page.
const dns = require('dns');
const https = require('https');
const net = require('net');
const { Readable } = require('stream');

const PRIVATE = new net.BlockList();
for (const range of [
    '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12',
    '192.0.0.0/24', '192.168.0.0/16', '198.18.0.0/15', '224.0.0.0/4', '240.0.0.0/4',
]) {
    const [address, bits] = range.split('/');
    PRIVATE.addSubnet(address, Number(bits));
}

// Node connects to exactly the address returned here. Checking the name earlier and connecting later
// would leave time to change its address in between (DNS rebinding).
function lookup(host, options, done) {
    dns.lookup(host, { all: true, family: 4 }, (err, addresses) => {
        if (err) return done(err);
        if (addresses.some(({ address }) => PRIVATE.check(address))) return done(new Error(`${host} is a private address`));
        if (options.all) done(null, addresses);
        else done(null, addresses[0].address, 4);
    });
}

// Redirects are not followed: the function gets the 3xx answer. Following one would skip the allow list.
async function safeFetch(address, { method, headers, body }) {
    const url = new URL(address);
    if (url.protocol !== 'https:' || url.port) throw new Error('only https:// on the normal port is allowed');
    // lookup isn't called for an IP address, so refuse those here. URL turns forms like 2130706433 into one.
    if (net.isIP(url.hostname) || url.hostname.startsWith('[')) throw new Error('use a name, not an IP address');

    const own = ['host', 'content-length', 'transfer-encoding', 'connection']; // Node sets these
    const allowed = Object.entries(headers || {}).filter(([name]) => !own.includes(name.toLowerCase()));
    const res = await new Promise((resolve, reject) => {
        https.request(url, { method, headers: Object.fromEntries(allowed), lookup, signal: AbortSignal.timeout(2000) }, resolve)
            .on('error', reject)
            .end(body);
    });
    return {
        status: res.statusCode,
        headers: Object.entries(res.headers).map(([name, value]) => [name, String(value)]),
        body: Readable.toWeb(res),
    };
}

module.exports = { safeFetch, lookup };
