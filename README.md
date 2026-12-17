# Website Health Check (GitHub Action)

A small, dependency-free GitHub Action that checks your site in CI and fails (or warns) on:

- **Missing security headers** – required ones fail, recommended ones warn (HSTS, X-Content-Type-Options, CSP, X-Frame-Options, Referrer-Policy, Permissions-Policy)
- **TLS certificate expiry** (or an untrusted/expired certificate)
- **Redirect problems** – loops, chains that are too long, final URL not HTTPS, http:// not redirecting to https://
- Error responses (4xx/5xx) on the final URL

Results show as annotations and in the job summary. Runs on Node 24, no install step, no network calls except to the URLs you list.

## Usage

```yaml
name: site-health
on:
  schedule: [{ cron: '0 6 * * *' }]
  workflow_dispatch:
jobs:
  health:
    runs-on: ubuntu-latest
    steps:
      - uses: wiks-sq/site-health-action@v1
        with:
          urls: |
            https://example.org
            https://www.example.org/app
          min-cert-days: 21
          max-redirects: 2
```

## Inputs

| Input | Default | Meaning |
|---|---|---|
| `urls` | – | URLs (newline or comma separated) |
| `min-cert-days` | `14` | fail if the certificate expires sooner |
| `max-redirects` | `3` | fail if the chain is longer |
| `required-headers` | `strict-transport-security,x-content-type-options` | missing = fail |
| `recommended-headers` | `content-security-policy,x-frame-options,referrer-policy,permissions-policy` | missing = warning |
| `fail-on-warning` | `false` | warnings fail the run |

Output `result`: JSON report.

## Limits (honest)

This is a quick CI guard, not a full audit. It does not parse CSP quality, check cipher suites, or crawl pages; it checks each URL you give it with a single GET. Some sites block datacenter IPs (GitHub runners), which shows up as a request failure or 403.

## Want more?

Free browser-based checkers (headers, SSL, redirects, DNS mail records): https://gigs.marginnotes.me/
A written, prioritised report for your site is available as a paid service from the same hub.

MIT licensed.

## More from the same author
- Free Finnish validation API (Y-tunnus, IBAN, viitenumero, hetu, holidays): https://api.marginnotes.me ; Pro bulk key (9 EUR): https://saarinen7.gumroad.com/l/mghikt

---

Free and open source. If it saves you time, you can [buy me a coffee](https://buymeacoffee.com/wikssq) ☕
