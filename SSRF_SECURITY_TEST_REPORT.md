# SSRF Security Test Report

**Objective:** Close the IPv4-mapped IPv6 bypass (`[::ffff:127.0.0.1]`), alternate IP representations, DNS rebinding / TOCTOU, and redirect bypasses in outbound HTTPS fetches (`DynamicConfigManager.reloadFromRemote()` and `GET /api/ituran`).

---

## 1. Hardened URL & IP Validation (`server/src/integrations/dynamic-config.ts`)
- **BEFORE:** `isBlockedSsrfHost()` used simplistic regexes and allowed IPv4-mapped IPv6 literals (`https://[::ffff:127.0.0.1]/`), hex forms (`::ffff:7f00:1`), decimal/hex IPv4 (`2130706433`, `0x7f000001`), shorthand IPv4 (`127.1`), CGNAT (`100.64.0.0/10`), and embedded credentials / non-443 ports.
- **CHANGE:**
  - Enforced `https:` only, no embedded username/password, port empty or `443` only.
  - Blocked `localhost`, `*.localhost`, `*.local`, `*.internal`, single-label decimal/hex integers, and shorthand/octal IPv4 forms.
  - Implemented `isBlockedIpAddress()` via `node:net` `net.isIP()` and full bitmask CIDR checks for IPv4 (`0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16`, `172.16/12`, `192.0.0/24`, `192.0.2/24`, `192.168/16`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, `224/4`, `240/4`) and IPv6 (`::`, `::1`, `fc00::/7`, `fe80::/10`, `ff00::/8`, `::ffff:0:0/96` covering **both dotted and hex forms**, `::/96`, `64:ff9b::/96`, `2002::/16`).
- **AFTER:** All private, loopback, link-local, metadata, CGNAT, multicast, reserved, and mapped/obfuscated forms are rejected.
- **TEST COMMAND:** `npm run server:test`
- **ACTUAL RESULT:** All 25 blocked URL vectors returned `null`, including `https://[::ffff:127.0.0.1]/secret`, `https://[::ffff:7f00:1]/secret`, `https://[::ffff:169.254.169.254]/latest/meta-data/`, `https://[::ffff:a9fe:a9fe]/latest/meta-data/`, `https://[64:ff9b::127.0.0.1]/secret`, `https://[2002:7f00:0001::]/secret`, `https://2130706433/secret`, `https://0x7f000001/secret`, `https://0177.0.0.1/secret`, and `https://127.1/secret`. `https://wts-app-noa.vercel.app/api/noa/config` remained allowed.
- **STATUS:** **PASS**

## 2. DNS Resolution Check & Pinned IP Execution (TOCTOU / DNS Rebinding Mitigation)
- **BEFORE:** `fetch()` resolved DNS independently after host validation, allowing DNS rebinding between check time and connection time.
- **CHANGE:**
  - Added `resolveAndValidateHttpsUrl()` using injectable `dns.lookup(hostname, { all: true, verbatim: true })` and failing closed if **any** returned record is blocked.
  - Added `safeHttpsFetchJson()` using `node:https` `https.request` with custom `lookup` callback pinning the pre-validated IP address (`pinnedAddress`, `pinnedFamily`), preserving TLS SNI (`servername: hostname`), `rejectUnauthorized: true`, strict timeout, `1MB` response cap, and rejecting all `3xx` redirects (`redirect_blocked`).
  - Wired `safeHttpsFetchJson()` into both `DynamicConfigManager.reloadFromRemote()` and `GET /api/ituran`.
- **AFTER:** Eliminates check-then-use DNS rebinding window and redirect SSRF bypasses.
- **TEST COMMAND:** `npm run server:test`
- **ACTUAL RESULT:**
  - Mixed DNS (`['93.184.216.34', '127.0.0.1']`) → rejected (`ok: false`).
  - Mapped IPv6 DNS (`['::ffff:169.254.169.254']`) → rejected (`ok: false`).
  - Public DNS (`['93.184.216.34']`) → accepted with `pinnedAddress: '93.184.216.34'` and preserved `hostname: 'public.example.test'`.
- **STATUS:** **PASS** (unit/DNS-mocked). Live outbound TLS request against an external Staging endpoint is **NOT VERIFIED** in this isolated environment.
