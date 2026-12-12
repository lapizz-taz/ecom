/** Pulls a parcel code out of what was scanned: the code itself, or the public tracking link on the label's QR. */
export function codeFrom(scanned: string): string {
  const text = scanned.trim()
  const fromLink = /\/t\/([A-Za-z0-9-]+)/.exec(text)?.[1]
  return (fromLink ?? text).toUpperCase().replace(/[^A-Z0-9-]/g, '')
}
