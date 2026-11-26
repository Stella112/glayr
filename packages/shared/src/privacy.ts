/**
 * Mask a person's name for logs and the demo (CLAUDE.md §1.4): "Ada Okafor" -> "A** O*****".
 * Keeps the first character of each word and the word length.
 */
export function maskName(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const chars = Array.from(word);
      return chars[0] + '*'.repeat(Math.max(chars.length - 1, 0));
    })
    .join(' ');
}
