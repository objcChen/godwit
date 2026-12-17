import { describe, expect, it } from 'vitest';
import { buildMobileEmailSrcDoc, rewriteEmailHtml } from './htmlSanitizer';

describe('htmlSanitizer', () => {
  it('strips scripts and inline event handlers', () => {
    const dirty = '<div onclick="alert(1)"><script>evil()</script><a href="javascript:steal()">Click</a></div>';
    const clean = rewriteEmailHtml(dirty, false, (u) => u);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('javascript:');
  });

  it('blocks remote images when disabled and rewrites via proxy when enabled', () => {
    const html = '<p><img src="https://img.example.com/a.jpg" alt="photo" /></p>';
    const blocked = rewriteEmailHtml(html, false, (u) => `http://127.0.0.1:9999/media/image?url=${encodeURIComponent(u)}`);
    expect(blocked).toContain('data-blocked-src="https://img.example.com/a.jpg"');
    expect(blocked).toContain('src=""');

    const allowed = rewriteEmailHtml(html, true, (u) => `http://127.0.0.1:9999/media/image?url=${encodeURIComponent(u)}`);
    expect(allowed).toContain('http://127.0.0.1:9999/media/image?url=https%3A%2F%2Fimg.example.com%2Fa.jpg');
    expect(allowed).toContain('loading="lazy"');
    expect(allowed).toContain('decoding="async"');
  });

  it('generates dark mode srcDoc with plain text fallback and deduplicated height observer', () => {
    const doc = buildMobileEmailSrcDoc({
      html: '',
      text: 'Hello <world>',
      darkMode: true,
      allowRemoteImages: false,
      buildImageUrl: (u) => u,
    });
    expect(doc).toContain('#191b20');
    expect(doc).toContain('Hello &lt;world&gt;');
    expect(doc).toContain('ResizeObserver');
    expect(doc).toContain('Math.abs(h - lastH) > 2');
  });
});
