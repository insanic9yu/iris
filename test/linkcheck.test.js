// linkcheck.js: detect private addresses, only https without local targets, allowed download addresses.
const test = require('node:test');
const assert = require('node:assert');
const L = require('../main/linkcheck');

test('private and local addresses are detected', () => {
  for (const ip of [
    '127.0.0.1',
    '10.1.2.3',
    '192.168.0.9',
    '172.16.0.1',
    '169.254.1.1',
    '::1',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '100.64.0.1'
  ])
    assert.strictEqual(L.isPrivateAddress(ip), true, ip);
  for (const ip of ['93.184.216.34', '8.8.8.8', '2606:4700:4700::1111']) assert.strictEqual(L.isPrivateAddress(ip), false, ip);
});

test('only https; no local targets, no credentials, no names that point to private addresses', async () => {
  const look = async h => (h === 'rebind.example' ? ['10.0.0.1'] : ['93.184.216.34']);
  const bad = [
    'http://example.com/a.json',
    'ftp://example.com/a.json',
    'https://localhost/a.json',
    'https://127.0.0.1/a.json',
    'https://192.168.1.5/a.json',
    'https://[::1]/a.json',
    'https://user:pw@example.com/a.json',
    'https://rebind.example/a.json',
    'no link',
    'https://printer.local/a.json'
  ];
  for (const u of bad) await assert.rejects(() => L.checkUrl(u, look), undefined, u);
  assert.strictEqual((await L.checkUrl('https://example.com/a.json', look)).host, 'example.com');
});

test('download addresses: only http(s) and magnet with xt; no spaces, no other schemes', () => {
  for (const u of ['https://example.com/a.zip', 'http://example.com/a', 'magnet:?xt=urn:btih:abc'])
    assert.strictEqual(L.isAllowedDownloadUri(u), true, u);
  for (const u of [
    'ftp://x/y',
    'javascript:alert(1)',
    'file:///c:/x',
    'magnet:?dn=x',
    'https://a b',
    '',
    5,
    null,
    'https://' + 'a'.repeat(2100)
  ])
    assert.strictEqual(L.isAllowedDownloadUri(u), false, String(u).slice(0, 30));
});
