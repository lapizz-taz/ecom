/**
 * A small copy of a product picture for lists, when its image server can make one: Shopify's CDN takes a `width`
 * (twice the shown size, for sharp phone screens). Other addresses are used as they are.
 */
export function thumbUrl(url: string, size: number): string {
  try {
    const u = new URL(url)
    if (u.hostname !== 'cdn.shopify.com') return url
    u.searchParams.set('width', String(Math.round(size * 2)))
    return u.toString()
  } catch {
    return url
  }
}
