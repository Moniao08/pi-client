(function () {
  const { Marked, hljs, DOMPurify } = window.__PiVendor || {};

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  let markedInstance = null;

  if (Marked && hljs) {
    const renderer = {
      code({ text, lang }) {
        const cleanLang = (lang || '').trim().split(/\s+/)[0];
        let highlighted;
        if (cleanLang && hljs.getLanguage(cleanLang)) {
          try {
            highlighted = hljs.highlight(text, { language: cleanLang }).value;
          } catch {
            highlighted = escapeHtml(text);
          }
        } else {
          try {
            highlighted = hljs.highlightAuto(text).value;
          } catch {
            highlighted = escapeHtml(text);
          }
        }
        const label = escapeHtml(cleanLang || 'text');
        return `
          <div class="code-wrap">
            <div class="code-header">
              <span class="code-lang">${label}</span>
              <button class="copy-code-btn" type="button" data-copy-code="1">复制代码</button>
            </div>
            <pre><code class="hljs">${highlighted}</code></pre>
          </div>
        `;
      },
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens);
        const safeHref = escapeHtml(href || '#');
        const tAttr = title ? ` title="${escapeHtml(title)}"` : '';
        return `<a href="${safeHref}" data-external-link="1"${tAttr}>${text}</a>`;
      }
    };

    markedInstance = new Marked({
      gfm: true,
      breaks: true
    });
    markedInstance.use({ renderer });
  }

  function renderMarkdown(text) {
    if (!text) return '';
    if (!markedInstance) {
      return `<p>${escapeHtml(text).replace(/\n/g, '<br>')}</p>`;
    }
    const rawHtml = markedInstance.parse(String(text));
    if (!DOMPurify) return rawHtml;
    return DOMPurify.sanitize(rawHtml, {
      ADD_ATTR: ['data-copy-code', 'data-external-link']
    });
  }

  window.PiMarkdown = {
    renderMarkdown,
    escapeHtml
  };
})();
