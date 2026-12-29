const test = require('node:test');
const assert = require('node:assert/strict');
const { validWebhook, pushedRepo } = require('./github.js');

test('webhook signature: the example from the GitHub docs', () => {
    const secret = "It's a Secret to Everybody";
    const signature = 'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17';
    assert.equal(validWebhook(secret, Buffer.from('Hello, World!'), signature), true);
    assert.equal(validWebhook(secret, Buffer.from('Hello, World?'), signature), false);
    assert.equal(validWebhook('wrong', Buffer.from('Hello, World!'), signature), false);
    assert.equal(validWebhook(secret, Buffer.from('Hello, World!'), undefined), false);
    assert.equal(validWebhook(secret, undefined, signature), false);
});

test('only pushes to the default branch deploy', () => {
    const repository = { default_branch: 'main', clone_url: 'https://github.com/a/b.git', html_url: 'https://github.com/a/b' };
    assert.equal(pushedRepo({ ref: 'refs/heads/main', repository }).length, 3);
    assert.deepEqual(pushedRepo({ ref: 'refs/heads/feature', repository }), []);
    assert.deepEqual(pushedRepo({ ref: 'refs/tags/main', repository }), []);
    assert.deepEqual(pushedRepo({}), []);
});
