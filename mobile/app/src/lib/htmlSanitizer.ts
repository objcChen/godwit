/**
 * Prepares sanitized email HTML for mobile WebView/iframe rendering:
 * - Strips any script/iframe/object/embed tags and inline event handlers as defense-in-depth
 * - Rewrites remote image src URLs through authenticated `/media/image?url=...&token=...`
 * - Blocks remote images when allowRemoteImages is false
 * - Wraps HTML in a responsive mobile document supporting dark mode & CSS gradients
 */

export interface RenderEmailOptions {
  html: string;
  text: string;
  darkMode: boolean;
  allowRemoteImages: boolean;
  buildImageUrl: (rawSrc: string) => string;
}

export function rewriteEmailHtml(
  rawHtml: string,
  allowRemoteImages: boolean,
  buildImageUrl: (rawSrc: string) => string,
): string {
  // Defense-in-depth sanitization alongside Go core sanitizer
  let clean = rawHtml
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<(iframe|object|embed|form)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, 'blocked:');

  // Rewrite <img src="..."> attributes
  clean = clean.replace(
    /(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2/gi,
    (full, prefix: string, quote: string, src: string) => {
      const trimmed = src.trim();
      if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
        return full;
      }
      if (!allowRemoteImages && /^https?:\/\//i.test(trimmed)) {
        return `${prefix}${quote}${quote} data-blocked-src=${quote}${trimmed}${quote}`;
      }
      if (/^(https?:\/\/|godwit-img:\/\/)/i.test(trimmed)) {
        const proxied = buildImageUrl(trimmed);
        return `${prefix}${quote}${proxied}${quote} loading="lazy" decoding="async"`;
      }
      return full;
    },
  );

  // Ensure links open externally
  clean = clean.replace(/<a\b(?![^>]*\btarget=)/gi, '<a target="_blank" rel="noopener noreferrer"');
  return clean;
}

export function buildMobileEmailSrcDoc(opts: RenderEmailOptions): string {
  const isPlain = !opts.html || opts.html.trim().length === 0;
  const bodyContent = isPlain
    ? `<pre class="godwit-plain">${escapeHtml(opts.text || '')}</pre>`
    : rewriteEmailHtml(opts.html, opts.allowRemoteImages, opts.buildImageUrl);

  const bg = opts.darkMode ? '#191b20' : '#ffffff';
  const fg = opts.darkMode ? '#f3f4f6' : '#141416';
  const linkColor = opts.darkMode ? '#60a5fa' : '#2563eb';
  const quoteBorder = opts.darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.18)';

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: ${bg};
    color: ${fg};
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", Roboto, sans-serif;
    font-size: 15px;
    line-height: 1.55;
    word-break: break-word;
    overflow-wrap: anywhere;
  }
  #godwit-mail-root {
    padding: 12px 4px;
    max-width: 100%;
    overflow-x: auto;
  }
  img {
    max-width: 100% !important;
    height: auto !important;
    border-radius: 6px;
  }
  img[data-blocked-src] {
    display: inline-block;
    min-width: 24px;
    min-height: 24px;
    border: 1px dashed ${quoteBorder};
    background: rgba(128,128,128,0.08);
  }
  table {
    max-width: 100% !important;
    border-collapse: collapse;
  }
  a {
    color: ${linkColor};
    text-decoration: underline;
  }
  blockquote {
    margin: 8px 0;
    padding-left: 12px;
    border-left: 3px solid ${quoteBorder};
    opacity: 0.85;
  }
  pre.godwit-plain {
    white-space: pre-wrap;
    font-family: inherit;
    margin: 0;
  }
  code, pre:not(.godwit-plain) {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 13px;
    background: rgba(128,128,128,0.12);
    padding: 2px 5px;
    border-radius: 4px;
  }
</style>
</head>
<body>
  <div id="godwit-mail-root">${bodyContent}</div>
  <script>
    (function () {
      var lastH = 0;
      var rafId = 0;
      function postHeight() {
        rafId = 0;
        var h = document.documentElement.scrollHeight || document.body.scrollHeight || 160;
        if (Math.abs(h - lastH) > 2) {
          lastH = h;
          window.parent && window.parent.postMessage({ type: 'godwit-reader-height', height: h }, '*');
        }
      }
      function scheduleHeight() {
        if (rafId) return;
        if (typeof requestAnimationFrame === 'function') {
          rafId = requestAnimationFrame(postHeight);
        } else {
          postHeight();
        }
      }
      window.addEventListener('load', scheduleHeight);
      window.addEventListener('resize', scheduleHeight);
      if (typeof ResizeObserver === 'function') {
        var root = document.getElementById('godwit-mail-root');
        if (root) {
          new ResizeObserver(scheduleHeight).observe(root);
        }
      }
      setTimeout(scheduleHeight, 80);
      setTimeout(scheduleHeight, 350);
    })();
  </script>
</body>
</html>`;
}

export function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
