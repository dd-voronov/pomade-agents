// An agent provider's icon (`ProviderAgent.icon`) as an image's address. The icon is another app's SVG
// text: it is shown only as an image, where its scripts and links are dead, never as markup.

/** The data URL of `svg`. An image takes no colour from the page, so `currentColor` is written as `color`. */
export function iconUrl(svg: string, color: string): string {
  // Encoded and decoded once: half a surrogate pair, which `encodeURIComponent` throws on, becomes U+FFFD.
  const text = new TextDecoder().decode(new TextEncoder().encode(svg.replace(/currentcolor/gi, color)));
  return `data:image/svg+xml,${encodeURIComponent(text)}`;
}
