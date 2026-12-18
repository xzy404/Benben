'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const requests = [];
const window = {
    location: { pathname: '/d/contest-1/user/3' },
    fetch: (url, options) => {
        requests.push({ url, options });
        return Promise.resolve({ json: () => Promise.resolve({ ok: 1 }) });
    },
};
vm.runInNewContext(fs.readFileSync(__dirname + '/../public/benben-shared.js', 'utf8'), { window });

(async () => {
    assert.equal(window.HydroBenben.domainPrefix(), '/d/contest-1');
    assert.equal(await window.HydroBenben.postForm('/save', { text: 'a b', n: 2 }), true);
    assert.equal(requests[0].options.body, 'text=a%20b&n=2');
    assert.equal(requests[0].options.method, 'POST');
    window.location.pathname = '/user/3';
    assert.equal(window.HydroBenben.domainPrefix(), '');
    console.log('Benben helper tests passed.');
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
