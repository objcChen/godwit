/**
 * Prepares sanitized email HTML for mobile WebView/iframe rendering:
 * - Strips any script/iframe/object/embed tags and inline event handlers as defense-in-depth
 * - Unescapes HTML entities (&amp;) in image URLs before proxying through `/media/image`
 * - Preserves raw remote URL in `data-direct-src` so the reader falls back directly if proxy fails (e.g. AVIF/SVG)
 * - Supports `data-bg` CSS background images emitted by core/mail/sanitize.go
 * - Supports macOS-style in-place HTML text translation via `translations` map
 * - Wraps HTML in a responsive mobile document supporting dark mode & CSS gradients
 */

export interface RenderEmailOptions {
  html: string;
  text: string;
  darkMode: boolean;
  allowRemoteImages: boolean;
  buildImageUrl: (rawSrc: string) => string;
  /** Optional map of original text -> translated text applied in-place like macOS reader. */
  translations?: Record<string, string> | null;
  /** Optional full translated plain text fallback for text/plain-only emails. */
  translatedText?: string | null;
}

export function decodeHtmlAttrEntities(value: string): string {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&#x27;', "'")
    .replaceAll('&#x2F;', '/');
}

export function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/**
 * Replaces text nodes in HTML in-place using Godwit's PreserveHTML translation map,
 * mirroring macOS `webui/reader.go` (`mail.MapHTMLText`).
 */
export function applyHtmlTranslations(html: string, translations?: Record<string, string> | null): string {
  if (!html || !translations || Object.keys(translations).length === 0) {
    return html;
  }

  // Fast lookup including trimmed fallback so minor whitespace differences still translate cleanly.
  const trimmedMap = new Map<string, string>();
  for (const [k, v] of Object.entries(translations)) {
    const tk = k.trim();
    if (tk && v) {
      trimmedMap.set(tk, v);
    }
  }

  const translateText = (raw: string): string => {
    if (Object.prototype.hasOwnProperty.call(translations, raw)) {
      return translations[raw];
    }
    const trimmed = raw.trim();
    if (!trimmed) return raw;
    const hit = trimmedMap.get(trimmed);
    if (!hit) return raw;
    const leading = raw.slice(0, raw.indexOf(trimmed));
    const trailing = raw.slice(raw.indexOf(trimmed) + trimmed.length);
    return leading + hit + trailing;
  };

  if (typeof DOMParser !== 'undefined' && typeof NodeFilter !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(`<div id="__godwit_tr_root__">${html}</div>`, 'text/html');
      const root = doc.getElementById('__godwit_tr_root__');
      if (root) {
        const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node) {
          const parentTag = node.parentElement?.tagName?.toUpperCase();
          if (parentTag !== 'SCRIPT' && parentTag !== 'STYLE' && node.nodeValue) {
            const replaced = translateText(node.nodeValue);
            if (replaced !== node.nodeValue) {
              node.nodeValue = replaced;
            }
          }
          node = walker.nextNode();
        }
        return root.innerHTML;
      }
    } catch {
      // Fallback to text-segment replacement below
    }
  }

  // Fallback for non-DOM environments: replace only text between HTML tags.
  return html.replace(/>([^<]+)</g, (_full, segment: string) => {
    const decoded = decodeHtmlAttrEntities(segment);
    const replaced = translateText(decoded);
    if (replaced === decoded) return `>${segment}<`;
    return `>${escapeHtml(replaced)}<`;
  });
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

  // Rewrite <img src="..."> attributes (unescaping &amp; before proxying!)
  clean = clean.replace(
    /(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2/gi,
    (full, prefix: string, quote: string, src: string) => {
      const decoded = decodeHtmlAttrEntities(src.trim());
      if (decoded.startsWith('data:') || decoded.startsWith('blob:')) {
        return full;
      }
      const normalized = decoded.startsWith('//') ? `https:${decoded}` : decoded;
      if (!allowRemoteImages && /^https?:\/\//i.test(normalized)) {
        return `${prefix}${quote}${quote} data-blocked-src=${quote}${escapeHtmlAttr(normalized)}${quote}`;
      }
      if (/^(https?:\/\/|godwit-img:\/\/)/i.test(normalized)) {
        const proxied = buildImageUrl(normalized);
        const directAttr = /^https?:\/\//i.test(normalized)
          ? ` data-direct-src=${quote}${escapeHtmlAttr(normalized)}${quote}`
          : '';
        return `${prefix}${quote}${escapeHtmlAttr(proxied)}${quote}${directAttr} decoding="async" referrerpolicy="no-referrer"`;
      }
      return full;
    },
  );

  // Rewrite data-bg="https://..." (emitted by core/mail/sanitize.go for CSS background images)
  if (allowRemoteImages) {
    clean = clean.replace(
      /\bdata-bg\s*=\s*(["'])([^"']+)\1/gi,
      (full, quote: string, rawBg: string) => {
        const decoded = decodeHtmlAttrEntities(rawBg.trim());
        const normalized = decoded.startsWith('//') ? `https:${decoded}` : decoded;
        if (!/^https?:\/\//i.test(normalized)) return full;
        const proxied = buildImageUrl(normalized);
        return `data-bg-url=${quote}${escapeHtmlAttr(proxied)}${quote} data-bg-direct=${quote}${escapeHtmlAttr(normalized)}${quote}`;
      },
    );
  }

  // Ensure links open externally
  clean = clean.replace(/<a\b(?![^>]*\btarget=)/gi, '<a target="_blank" rel="noopener noreferrer"');
  return clean;
}

export function buildMobileEmailSrcDoc(opts: RenderEmailOptions): string {
  const isPlain = !opts.html || opts.html.trim().length === 0;
  let bodyContent: string;
  if (isPlain) {
    const plain = opts.text || '';
    let translatedPlain = plain;
    if (opts.translations && Object.keys(opts.translations).length > 0) {
      translatedPlain =
        opts.translations[plain] ||
        opts.translations[plain.trim()] ||
        plain
          .split('\n')
          .map((line) => opts.translations?.[line] || opts.translations?.[line.trim()] || line)
          .join('\n');
      if (translatedPlain === plain && opts.translatedText) {
        translatedPlain = opts.translatedText;
      }
    } else if (opts.translatedText) {
      translatedPlain = opts.translatedText;
    }
    bodyContent = `<pre class="godwit-plain">${escapeHtml(translatedPlain)}</pre>`;
  } else {
    const rewritten = rewriteEmailHtml(opts.html, opts.allowRemoteImages, opts.buildImageUrl);
    bodyContent = applyHtmlTranslations(rewritten, opts.translations);
  }

  const bg = opts.darkMode ? '#191b20' : '#ffffff';
  const fg = opts.darkMode ? '#f3f4f6' : '#141416';
  const linkColor = opts.darkMode ? '#60a5fa' : '#2563eb';
  const quoteBorder = opts.darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.18)';

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="referrer" content="no-referrer" />
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    overflow-y: hidden;
    background: ${bg};
    color: ${fg};
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", Roboto, sans-serif;
    font-size: 15px;
    line-height: 1.55;
    word-break: break-word;
    overflow-wrap: anywhere;
  }
  #godwit-mail-root {
    padding: 8px 2px 12px;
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
        var root = document.getElementById('godwit-mail-root');
        var h = Math.max(
          root ? root.scrollHeight : 0,
          document.body ? document.body.scrollHeight : 0,
          140
        );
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
      // Apply CSS background images from data-bg-url (with direct fallback)
      var bgNodes = document.querySelectorAll('[data-bg-url]');
      for (var i = 0; i < bgNodes.length; i++) {
        (function (el) {
          var proxied = el.getAttribute('data-bg-url');
          var direct = el.getAttribute('data-bg-direct');
          if (proxied) {
            el.style.backgroundImage = 'url("' + proxied.replace(/"/g, '\\"') + '")';
            if (direct) {
              var probe = new Image();
              probe.referrerPolicy = 'no-referrer';
              probe.onerror = function () {
                el.style.backgroundImage = 'url("' + direct.replace(/"/g, '\\"') + '")';
              };
              probe.src = proxied;
            }
          }
        })(bgNodes[i]);
      }
      // Fallback to direct HTTPS URL if /media/image proxy fails (e.g., SVG/AVIF/hotlink/timeout)
      var imgs = document.querySelectorAll('img');
      for (var j = 0; j < imgs.length; j++) {
        (function (img) {
          img.addEventListener('load', scheduleHeight);
          img.addEventListener('error', function () {
            var direct = img.getAttribute('data-direct-src');
            if (direct && img.getAttribute('data-fallback-tried') !== '1') {
              img.setAttribute('data-fallback-tried', '1');
              img.src = direct;
            } else {
              scheduleHeight();
            }
          });
        })(imgs[j]);
      }
      window.addEventListener('load', scheduleHeight);
      window.addEventListener('resize', scheduleHeight);
      if (typeof ResizeObserver === 'function') {
        var root = document.getElementById('godwit-mail-root');
        if (root) {
          new ResizeObserver(scheduleHeight).observe(root);
        }
      }
      setTimeout(scheduleHeight, 60);
      setTimeout(scheduleHeight, 260);
      setTimeout(scheduleHeight, 800);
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
