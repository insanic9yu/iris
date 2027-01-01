// Check addresses (shared by TorBox and scrapers):
//  - checkUrl: only https, no credentials, no local or private targets (also not via names that point to such addresses)
//  - isAllowedDownloadUri: which download addresses Iris passes on at all (http(s) and magnet:)
const dns = require('dns');
const net = require('net');

function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === '::' || v === '::1') return true;
    const m = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (m) return isPrivateAddress(m[1]);
    return /^f[cd]/.test(v) || /^fe[89ab]/.test(v); // fc00::/7 (private), fe80::/10 (link-local)
  }
  return true;
}

// Throws an error with a readable text if the address is not allowed. Returns the checked URL.
async function checkUrl(link, lookup) {
  let u;
  try {
    u = new URL(link);
  } catch (e) {
    throw new Error('Not a valid link');
  }
  if (u.protocol !== 'https:') throw new Error('Only https links are allowed');
  if (u.username || u.password) throw new Error('Links with a login are not allowed');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || /\.(local|localhost|internal|lan)$/i.test(host)) throw new Error('Local addresses are not allowed');
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new Error('Local addresses are not allowed');
    return u;
  }
  let addrs;
  try {
    addrs = await lookup(host);
  } catch (e) {
    throw new Error('Address not found');
  }
  if (!addrs.length || addrs.some(isPrivateAddress)) throw new Error('Local addresses are not allowed');
  return u;
}
const defaultLookup = async host => (await dns.promises.lookup(host, { all: true })).map(a => a.address);

function isAllowedDownloadUri(u) {
  if (typeof u !== 'string' || !u.length || u.length > 2000 || /\s/.test(u)) return false;
  if (/^https?:\/\//i.test(u)) return true;
  if (/^magnet:\?/i.test(u)) {
    try {
      const parsed = new URL(u);
      return parsed.protocol === 'magnet:' && parsed.searchParams.has('xt');
    } catch (e) {
      return false;
    }
  }
  return false;
}

module.exports = { isPrivateAddress, checkUrl, defaultLookup, isAllowedDownloadUri };
