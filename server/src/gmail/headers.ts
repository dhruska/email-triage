/** Splits a From header such as `"Acme Jobs" <jobs@example.com>` into a name and an address. */
export function parseAddress(header: string): { name: string; address: string } {
  const value = header.trim();
  const angle = /^(.*?)\s*<([^<>]+)>\s*$/.exec(value);
  if (angle) {
    const name = angle[1]!
      .trim()
      .replace(/^"(.*)"$/, '$1')
      .replace(/\\(.)/g, '$1');
    return { name, address: angle[2]!.trim().toLowerCase() };
  }
  return { name: '', address: value.toLowerCase() };
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Gmail's snippets are HTML-escaped; turn them back into plain text. */
export function decodeSnippet(snippet: string): string {
  return snippet
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name: string) => ENTITIES[name.toLowerCase()] ?? match);
}
