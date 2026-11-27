/**
 * One .env reader for the server and the probes.
 * Node's --env-file treats an unquoted `#` as a comment even inside a value, which silently truncated an OKX
 * passphrase containing `#` (found 2026-11-27). Rules here:
 * - `KEY=value` lines; blank lines and lines starting with `#` are ignored.
 * - Quoted values ("…" or '…') are taken literally up to the closing quote.
 * - In unquoted values, a comment starts only at whitespace followed by `#`; the value is trimmed.
 * - `KEY=   # note` is an empty value; a value that really starts with `#` must be quoted.
 */
export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const key = m[1]!;
    let value = m[2]!;
    const q = value[0];
    if ((q === '"' || q === "'") && value.indexOf(q, 1) > 0) {
      value = value.slice(1, value.indexOf(q, 1));
    } else if (value.startsWith('#')) {
      value = ''; // `KEY=   # comment` (as in .env.example). A value that really starts with # must be quoted.
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    out[key] = value;
  }
  return out;
}
