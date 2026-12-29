const test = require('node:test');
const assert = require('node:assert/strict');
const dns = require('dns');
const { safeFetch, lookup } = require('./safeFetch.js');

const get = (url) => safeFetch(url, { method: 'GET' });

test('refuses addresses that are not a public https name', async () => {
    for (const url of ['http://example.com', 'https://example.com:9000', 'ftp://example.com']) {
        await assert.rejects(get(url), /only https/, url);
    }
    // The last three are 127.0.0.1 written differently.
    for (const url of ['https://169.254.169.254', 'https://8.8.8.8', 'https://[::1]', 'https://2130706433', 'https://0x7f.1', 'https://127.1']) {
        await assert.rejects(get(url), /not an IP/, url);
    }
});

test('refuses a public name that points to a private address', async (t) => {
    for (const address of ['127.0.0.1', '10.0.0.5', '172.18.0.3', '192.168.65.254', '169.254.169.254', '100.64.0.1', '0.0.0.0']) {
        // One good address next to a bad one is refused too.
        t.mock.method(dns, 'lookup', (host, options, done) => done(null, [{ address: '93.184.215.14', family: 4 }, { address, family: 4 }]));
        await assert.rejects(get('https://rebind.example.com'), /private address/, address);
        t.mock.restoreAll();
    }
});

test('connects to the address that was checked', (t) => {
    t.mock.method(dns, 'lookup', (host, options, done) => done(null, [{ address: '93.184.215.14', family: 4 }]));
    lookup('example.com', {}, (err, address, family) => assert.deepEqual([err, address, family], [null, '93.184.215.14', 4]));
});
