import { describe, expect, it } from 'vitest';
import { applyHtmlTranslations, buildMobileEmailSrcDoc, rewriteEmailHtml } from './htmlSanitizer';

describe('htmlSanitizer', () => {
  it('strips scripts and inline event handlers', () => {
    const dirty = '<div onclick="alert(1)"><script>evil()</script><a href="javascript:steal()">Click</a></div>';
    const clean = rewriteEmailHtml(dirty, false, (u) => u);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('javascript:');
  });

  it('blocks remote images when disabled and rewrites via proxy with &amp; unescaped when enabled', () => {
    const html = '<p><img src="https://img.example.com/a.jpg?w=600&amp;sig=abc" alt="photo" /></p>';
    const blocked = rewriteEmailHtml(html, false, (u) => `http://127.0.0.1:9999/media/image?url=${encodeURIComponent(u)}`);
    expect(blocked).toContain('data-blocked-src="https://img.example.com/a.jpg?w=600&amp;sig=abc"');
    expect(blocked).toContain('src=""');

    const allowed = rewriteEmailHtml(html, true, (u) => `http://127.0.0.1:9999/media/image?url=${encodeURIComponent(u)}`);
    // &amp; must be decoded to & before encodeURIComponent so query params survive intact
    expect(allowed).toContain(
      'http://127.0.0.1:9999/media/image?url=https%3A%2F%2Fimg.example.com%2Fa.jpg%3Fw%3D600%26sig%3Dabc',
    );
    expect(allowed).toContain('data-direct-src="https://img.example.com/a.jpg?w=600&amp;sig=abc"');
    expect(allowed).toContain('decoding="async"');
  });

  it('rewrites data-bg remote background images when enabled', () => {
    const html = '<div data-bg="https://cdn.example.com/hero.png?a=1&amp;b=2">Banner</div>';
    const rewritten = rewriteEmailHtml(html, true, (u) => `http://127.0.0.1:9999/media/image?url=${encodeURIComponent(u)}`);
    expect(rewritten).toContain('data-bg-url="http://127.0.0.1:9999/media/image?url=https%3A%2F%2Fcdn.example.com%2Fhero.png%3Fa%3D1%26b%3D2"');
    expect(rewritten).toContain('data-bg-direct="https://cdn.example.com/hero.png?a=1&amp;b=2"');
  });

  it('applies macOS-style in-place HTML text translations while preserving markup', () => {
    const html = '<div><h1>Hello world</h1><p>Read more <strong>today</strong></p><img src="https://a.com/x.png" /></div>';
    const translated = applyHtmlTranslations(html, {
      'Hello world': '你好世界',
      'Read more': '阅读更多',
      today: '今天',
    });
    expect(translated).toContain('<h1>你好世界</h1>');
    expect(translated).toContain('阅读更多');
    expect(translated).toContain('<strong>今天</strong>');
    expect(translated).toContain('<img src="https://a.com/x.png"');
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
