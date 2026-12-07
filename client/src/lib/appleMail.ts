/*
 * Apple Mail opens a message from a message: link holding its Message-ID header, on iPhone, iPad
 * and Mac, if Mail has the same account. Other systems have nothing to open it, so the link is
 * shown only on Apple devices.
 */

/** iPhone, iPad (which reports itself as a Mac) or Mac. */
export function isAppleDevice(userAgent = navigator.userAgent): boolean {
  return /iPhone|iPad|iPod|Macintosh/.test(userAgent);
}

/** A link that opens the email in Apple Mail. */
export function appleMailLink(messageId: string): string {
  return `message://${encodeURIComponent(`<${messageId}>`)}`;
}
