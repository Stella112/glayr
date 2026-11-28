Trimmed real copies of the two public phishing lists Glayr Watch ingests (fetched 2026-11-28):

- `scamsniffer-domains.sample.json`: first 25 entries of
  `https://raw.githubusercontent.com/scamsniffer/scam-database/main/blacklist/domains.json` (full list: 363,519
  strings; GPL-3.0) plus one real entry with a port (`pqwnsa.top:448`).
- `metamask-config.sample.json`: `version`, `tolerance`, `fuzzylist` in full, first 15 `whitelist` and first 25
  `blacklist` entries of `https://raw.githubusercontent.com/MetaMask/eth-phishing-detect/main/src/config.json`
  (full blacklist: 120,589; DBAD licence) plus one real entry with underscores.

Glayr reads the lists at runtime and does not redistribute them.
