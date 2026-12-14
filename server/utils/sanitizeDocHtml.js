import sanitizeHtml from 'sanitize-html';

const ALLOWED_TAGS = [
  'div', 'span', 'p', 'br', 'hr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'b', 'strong', 'i', 'em', 'u', 's', 'sub', 'sup',
  'ul', 'ol', 'li',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'colgroup', 'col', 'caption',
  'blockquote', 'pre', 'code', 'a', 'img',
  'section', 'header', 'footer', 'article', 'small', 'mark',
  'dl', 'dt', 'dd', 'center', 'font'
];

const SAFE_STYLE_PROP = /^[a-z-]+$/i;
const DANGEROUS_CSS_VALUE = /expression\s*\(|javascript:|vbscript:|data:text\/html|-moz-binding|behavior\s*:/i;

function cleanInlineStyle(rawStyle) {
  if (!rawStyle || typeof rawStyle !== 'string') return '';
  const parts = rawStyle.split(';');
  const safeParts = [];
  for (const part of parts) {
    const colonIdx = part.indexOf(':');
    if (colonIdx === -1) continue;
    const prop = part.slice(0, colonIdx).trim();
    const val = part.slice(colonIdx + 1).trim();
    if (!prop || !val) continue;
    if (!SAFE_STYLE_PROP.test(prop)) continue;
    if (DANGEROUS_CSS_VALUE.test(val)) continue;
    safeParts.push(`${prop}:${val}`);
  }
  return safeParts.join(';');
}

export function sanitizeDocumentHtml(html) {
  if (html === null || html === undefined) return html;
  const input = String(html);
  if (!input.trim()) return input;

  return sanitizeHtml(input, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      '*': [
        'style', 'class', 'id', 'align', 'valign', 'title',
        'colspan', 'rowspan', 'width', 'height', 'border',
        'cellpadding', 'cellspacing', 'contenteditable', 'data-*'
      ],
      a: ['href', 'target', 'rel'],
      img: ['src', 'alt', 'width', 'height'],
      font: ['face', 'size', 'color'],
      col: ['span', 'width'],
      colgroup: ['span', 'width']
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: {
      img: ['http', 'https', 'data']
    },
    allowProtocolRelative: false,
    transformTags: {
      '*': (tagName, attribs) => {
        const nextAttribs = { ...attribs };
        if (nextAttribs.style) {
          const cleaned = cleanInlineStyle(nextAttribs.style);
          if (cleaned) nextAttribs.style = cleaned;
          else delete nextAttribs.style;
        }
        return { tagName, attribs: nextAttribs };
      },
      a: (tagName, attribs) => {
        const nextAttribs = { ...attribs };
        if (nextAttribs.style) {
          const cleaned = cleanInlineStyle(nextAttribs.style);
          if (cleaned) nextAttribs.style = cleaned;
          else delete nextAttribs.style;
        }
        if (nextAttribs.target === '_blank') {
          nextAttribs.rel = 'noopener noreferrer';
        }
        return { tagName, attribs: nextAttribs };
      }
    }
  });
}
