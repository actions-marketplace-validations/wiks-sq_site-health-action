'use strict';
// Website Health Check - zero dependencies. Checks: redirects (HTTP->HTTPS, chain length/loops), TLS expiry, security headers.
const https = require('https');
const http = require('http');
const tls = require('tls');
const fs = require('fs');

const inp = (n, d) => (process.env['INPUT_' + n.toUpperCase().replace(/ /g, '_')] || d || '').trim();
const list = s => s.split(/[\n,]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
const urls = inp('urls').split(/[\n,\s]+/).filter(Boolean).map(u => /^https?:\/\//i.test(u) ? u : 'https://' + u);
const minDays = Number(inp('min-cert-days', '14'));
const maxRedirects = Number(inp('max-redirects', '3'));
const required = list(inp('required-headers', 'strict-transport-security,x-content-type-options'));
const recommended = list(inp('recommended-headers', 'content-security-policy,x-frame-options,referrer-policy,permissions-policy'));
const failOnWarn = inp('fail-on-warning', 'false') === 'true';

const esc = s => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const annot = (lvl, msg) => console.log(`::${lvl}::${esc(msg)}`);

function req(u, method) {
  return new Promise((resolve, reject) => {
    const url = new URL(u);
    const lib = url.protocol === 'https:' ? https : http;
    const r = lib.request(url, { method, timeout: 15000, headers: { 'user-agent': 'site-health-action/1.0 (+github.com/wiks-sq/site-health-action)' } }, res => {
      res.resume();
      resolve({ status: res.statusCode, headers: res.headers });
    });
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', reject);
    r.end();
  });
}

function certInfo(host, port) {
  return new Promise((resolve, reject) => {
    const s = tls.connect({ host, port, servername: host, timeout: 15000 }, () => {
      const c = s.getPeerCertificate();
      const authorized = s.authorized, err = s.authorizationError;
      s.end();
      resolve({ validTo: new Date(c.valid_to), authorized, err });
    });
    s.on('timeout', () => s.destroy(new Error('timeout')));
    s.on('error', reject);
  });
}

async function follow(start) {
  const chain = [];
  let cur = start;
  for (let i = 0; i <= maxRedirects + 5; i++) {
    const r = await req(cur, 'GET');
    chain.push({ url: cur, status: r.status });
    if (r.status >= 300 && r.status < 400 && r.headers.location) {
      const next = new URL(r.headers.location, cur).toString();
      if (chain.some(c => c.url === next)) { chain.loop = true; break; }
      cur = next;
    } else return { chain, final: r };
  }
  return { chain, final: null };
}

async function check(u) {
  const errors = [], warnings = [], info = {};
  const url = new URL(u);
  try {
    // redirects
    const { chain, final } = await follow(u);
    info.redirects = chain.length - 1;
    if (chain.loop) errors.push('redirect loop detected');
    else if (!final) errors.push(`redirect chain longer than ${maxRedirects}`);
    else {
      if (chain.length - 1 > maxRedirects) errors.push(`redirect chain has ${chain.length - 1} hops (max ${maxRedirects}): ${chain.map(c => c.status).join('>')}`);
      if (final.status >= 400) errors.push(`final response status ${final.status}`);
      const finalUrl = chain[chain.length - 1].url;
      info.finalUrl = finalUrl;
      if (!finalUrl.startsWith('https://')) errors.push('final URL is not HTTPS');
      const h = final.headers;
      for (const n of required) if (!h[n]) errors.push(`missing header: ${n}`);
      for (const n of recommended) if (!h[n]) warnings.push(`missing recommended header: ${n}`);
      const hsts = h['strict-transport-security'];
      if (hsts) { const m = /max-age=(\d+)/i.exec(hsts); if (!m || Number(m[1]) < 15552000) warnings.push('HSTS max-age is below 180 days'); }
    }
    // http -> https
    if (url.protocol === 'https:') {
      try {
        const r = await req('http://' + url.host + '/', 'GET');
        const loc = r.headers.location || '';
        if (!(r.status >= 300 && r.status < 400 && /^https:/i.test(loc) || r.status >= 300 && r.status < 400 && loc.startsWith('/'))) warnings.push(`http:// does not redirect to https:// (status ${r.status})`);
      } catch (e) { /* port 80 closed is acceptable */ }
      // TLS
      const c = await certInfo(url.hostname, Number(url.port) || 443);
      const days = Math.floor((c.validTo - Date.now()) / 864e5);
      info.certDaysLeft = days;
      if (!c.authorized) errors.push(`certificate not trusted: ${c.err}`);
      if (days < 0) errors.push(`certificate expired ${-days} days ago`);
      else if (days < minDays) errors.push(`certificate expires in ${days} days (min ${minDays})`);
    }
  } catch (e) { errors.push('request failed: ' + e.message); }
  return { url: u, errors, warnings, info };
}

(async () => {
  if (!urls.length) { annot('error', 'input "urls" is empty'); process.exit(1); }
  const results = [];
  for (const u of urls) results.push(await check(u));
  let bad = 0, warn = 0;
  const md = ['## Website Health Check', '', '| URL | Result | Cert days left | Redirects |', '|---|---|---|---|'];
  for (const r of results) {
    for (const e of r.errors) annot('error', `${r.url}: ${e}`);
    for (const w of r.warnings) annot('warning', `${r.url}: ${w}`);
    bad += r.errors.length; warn += r.warnings.length;
    const status = r.errors.length ? `FAIL (${r.errors.length})` : r.warnings.length ? `WARN (${r.warnings.length})` : 'OK';
    console.log(`${status}  ${r.url}  cert=${r.info.certDaysLeft ?? '-'}d redirects=${r.info.redirects ?? '-'}`);
    md.push(`| ${r.url} | ${status} | ${r.info.certDaysLeft ?? '-'} | ${r.info.redirects ?? '-'} |`);
  }
  md.push('', 'Free checkers & paid full report: https://gigs.marginnotes.me/tools/');
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md.join('\n') + '\n');
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'result=' + JSON.stringify(results) + '\n');
  process.exit(bad || (failOnWarn && warn) ? 1 : 0);
})();
