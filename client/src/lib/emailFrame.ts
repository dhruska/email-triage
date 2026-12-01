/*
 * Builds the document an email is shown in, with three layers of protection:
 * 1. The frame is sandboxed with no scripts and no access to the app (EMAIL_FRAME_SANDBOX).
 * 2. Before the email reaches the frame, every reference to something on the internet that would
 *    load by itself (images, often tracking pixels, plus styles, fonts and frames) is removed,
 *    using an inert parser that loads nothing. Browsers can fetch images early, before a policy
 *    inside the document applies, so this layer is what keeps images from loading.
 * 3. A content policy inside the frame blocks anything that slips through.
 * Images load only when the reader asks, and even then nothing else does.
 */

/** Links open in a new tab; nothing else is allowed, not even scripts or same-origin access. */
export const EMAIL_FRAME_SANDBOX = 'allow-popups allow-popups-to-escape-sandbox';

export function emailPolicy(loadImages: boolean): string {
  return [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    `img-src data:${loadImages ? ' https: http:' : ''}`,
    'font-src data:',
    "form-action 'none'",
  ].join('; ');
}

const escapeAttribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** A URL on the internet: http, https, or protocol-relative (//host/...). */
const REMOTE_URL = /^\s*(https?:)?\/\//i;
/** url(...) in CSS pointing at the internet. */
const REMOTE_CSS_URL = /url\(\s*(['"]?)\s*(https?:)?\/\/[^)]*?\1\s*\)/gi;
/** Attributes that load something by themselves. Link targets (a href) stay, since they don't. */
const LOADING_ATTRIBUTES = ['src', 'srcset', 'background', 'poster', 'data', 'lowsrc', 'dynsrc'];
/** Elements an email never needs that could load things or change where links go. */
const REMOVED_ELEMENTS = 'script, link, base, meta, iframe, frame, frameset, object, embed, applet';

/**
 * The email's HTML with everything that would load from the internet by itself removed: remote
 * images (unless loadImages), stylesheets, imported fonts and frames. Uses an inert parser, so
 * nothing loads while it works.
 */
export function stripRemoteContent(html: string, loadImages: boolean): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll(REMOVED_ELEMENTS).forEach((element) => element.remove());

  for (const element of doc.querySelectorAll('*')) {
    if (!loadImages) {
      for (const name of LOADING_ATTRIBUTES) {
        const value = element.getAttribute(name);
        if (value === null) continue;
        const remote =
          name === 'srcset' ? /(^|,)\s*(https?:)?\/\//i.test(value) : REMOTE_URL.test(value);
        if (remote) element.removeAttribute(name);
      }
      // SVG images and references.
      for (const name of ['href', 'xlink:href']) {
        const value = element.getAttribute(name);
        if (
          value &&
          REMOTE_URL.test(value) &&
          ['image', 'use', 'feimage'].includes(element.localName.toLowerCase())
        ) {
          element.removeAttribute(name);
        }
      }
      const style = element.getAttribute('style');
      if (style && REMOTE_CSS_URL.test(style)) {
        element.setAttribute('style', style.replace(REMOTE_CSS_URL, 'none'));
      }
      REMOTE_CSS_URL.lastIndex = 0;
    }
    if (element.localName === 'style') {
      let css = (element.textContent ?? '').replace(/@import[^;]*;?/gi, '');
      if (!loadImages) css = css.replace(REMOTE_CSS_URL, 'none');
      element.textContent = css;
    }
  }
  return doc.head.innerHTML + doc.body.innerHTML;
}

/** The whole document for the frame's srcdoc. */
export function emailDocument(html: string, loadImages: boolean): string {
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(emailPolicy(loadImages))}">`,
    '<meta name="referrer" content="no-referrer">',
    '<base target="_blank">',
    '<style>html{color-scheme:light}body{margin:0;padding:16px;font:15px/1.5 system-ui,sans-serif;color:#14181c;background:#fff;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style>',
    '</head><body>',
    stripRemoteContent(html, loadImages),
    '</body></html>',
  ].join('');
}

/** Whether the email has images from the internet that are being held back. */
export function hasRemoteImages(html: string): boolean {
  return /<img\b[^>]*\bsrc\s*=\s*["']?\s*https?:/i.test(html) || /url\(\s*["']?https?:/i.test(html);
}
