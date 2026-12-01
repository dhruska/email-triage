import { describe, expect, it } from 'vitest';
import {
  EMAIL_FRAME_SANDBOX,
  emailDocument,
  emailPolicy,
  hasRemoteImages,
  stripRemoteContent,
} from './emailFrame';

describe('the email frame', () => {
  it('never allows scripts or access to the app', () => {
    expect(EMAIL_FRAME_SANDBOX).not.toMatch(
      /allow-scripts|allow-same-origin|allow-forms|allow-top-navigation/,
    );
  });

  it('blocks everything from the internet, including images, unless images are asked for', () => {
    expect(emailPolicy(false)).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'",
    );
    expect(emailPolicy(true)).toContain('img-src data: https: http:');
    expect(emailPolicy(true)).toContain("default-src 'none'");
  });

  it('puts the policy first, then the email, and opens links in new tabs without a referrer', () => {
    const doc = emailDocument(
      '<p>Hello</p><meta http-equiv="Content-Security-Policy" content="img-src *">',
      false,
    );
    expect(doc.indexOf('Content-Security-Policy')).toBeLessThan(doc.indexOf('<p>Hello</p>'));
    expect(doc).toContain('<base target="_blank">');
    expect(doc).toContain('<meta name="referrer" content="no-referrer">');
  });

  it('notices remote images, in tags or styles', () => {
    expect(hasRemoteImages('<img src="https://images.example.com/a.png">')).toBe(true);
    expect(
      hasRemoteImages('<div style="background:url(\'http://images.example.com/b.png\')">'),
    ).toBe(true);
    expect(hasRemoteImages('<img src="data:image/png;base64,AAAA">')).toBe(false);
    expect(hasRemoteImages('<p>No images</p>')).toBe(false);
  });
});

describe('stripRemoteContent', () => {
  const email = [
    '<style>@import url("https://fonts.example.com/f.css"); .hero { background: url(https://images.example.com/bg.png); color: red }</style>',
    '<link rel="stylesheet" href="https://styles.example.com/s.css">',
    '<meta http-equiv="refresh" content="0;url=https://evil.example.com/">',
    '<base href="https://evil.example.com/">',
    '<p>Hello <a href="https://acme.example.com/read">read more</a></p>',
    '<img src="https://tracker.example.com/pixel.gif" alt="">',
    '<img src="//images.example.com/relative.png" alt="relative">',
    '<img srcset="https://images.example.com/a.png 1x, https://images.example.com/b.png 2x" alt="set">',
    '<img src="data:image/png;base64,AAAA" alt="inline">',
    '<table background="https://images.example.com/t.png"><tr><td style="background-image:url(\'https://images.example.com/c.png\')">cell</td></tr></table>',
    '<svg><image href="https://images.example.com/s.svg"></image></svg>',
    '<video poster="https://images.example.com/p.png"></video>',
    '<script>alert(1)</script><iframe src="https://evil.example.com/"></iframe>',
  ].join('');

  it('removes everything that would load from the internet by itself', () => {
    const safe = stripRemoteContent(email, false);
    expect(safe).not.toMatch(/https?:\/\/(images|tracker|fonts|styles|evil)\.example\.com/);
    expect(safe).not.toContain('//images.example.com');
    expect(safe).not.toMatch(/<(script|link|base|meta|iframe)/i);
    expect(safe).not.toContain('@import');
  });

  it('keeps the content, links, inline images and harmless styles', () => {
    const safe = stripRemoteContent(email, false);
    expect(safe).toContain('<a href="https://acme.example.com/read">read more</a>');
    expect(safe).toContain('src="data:image/png;base64,AAAA"');
    expect(safe).toContain('color: red');
    expect(safe).toContain('cell');
  });

  it('keeps images, and only images, once the reader asks for them', () => {
    const withImages = stripRemoteContent(email, true);
    expect(withImages).toContain('src="https://tracker.example.com/pixel.gif"');
    expect(withImages).toContain('https://images.example.com/bg.png');
    expect(withImages).not.toMatch(/<(script|link|base|meta|iframe)/i);
    expect(withImages).not.toContain('@import');
  });

  it('is what the frame shows', () => {
    expect(emailDocument(email, false)).not.toContain('tracker.example.com');
  });
});
