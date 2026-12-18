// server/services/htmlDocxConverter.js
import {
  Document,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  Packer,
  BorderStyle,
  WidthType,
  AlignmentType
} from 'docx';

const CELL_BORDERS_ALL = {
  top: { style: BorderStyle.SINGLE, size: 1, color: '999999' },
  bottom: { style: BorderStyle.SINGLE, size: 1, color: '999999' },
  left: { style: BorderStyle.SINGLE, size: 1, color: '999999' },
  right: { style: BorderStyle.SINGLE, size: 1, color: '999999' }
};

const CELL_BORDERS_NONE = {
  top: { style: BorderStyle.NONE, size: 0, color: 'auto' },
  bottom: { style: BorderStyle.NONE, size: 0, color: 'auto' },
  left: { style: BorderStyle.NONE, size: 0, color: 'auto' },
  right: { style: BorderStyle.NONE, size: 0, color: 'auto' }
};

const CELL_PADDING = {
  top: 100,
  bottom: 100,
  left: 150,
  right: 150
};

const CELL_PADDING_COMPACT = {
  top: 40,
  bottom: 40,
  left: 60,
  right: 60
};

const VOID_TAGS = new Set([
  'br', 'hr', 'img', 'input', 'meta', 'link', 'col', 'wbr', 'area', 'base', 'embed', 'param', 'source', 'track'
]);

const BLOCK_TAGS = new Set([
  'div', 'p', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'hr',
  'blockquote', 'section', 'article', 'header', 'footer', 'pre'
]);

const NAMED_ENTITIES = {
  nbsp: ' ',
  laquo: '«',
  raquo: '»',
  mdash: '—',
  ndash: '–',
  bull: '•',
  middot: '·',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  sect: '§',
  deg: '°',
  times: '×',
  plusmn: '±',
  rub: '₽',
  numero: '№',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'"
};

export function decodeHtmlEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&([a-zA-Z]+);/g, (m, name) => (NAMED_ENTITIES[name] !== undefined ? NAMED_ENTITIES[name] : m))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

export function parseAlignmentFromAttributes(attrStr = '') {
  if (!attrStr) return undefined;
  const styleMatch = attrStr.match(/text-align\s*:\s*(left|right|center|justify)/i);
  const raw = styleMatch
    ? styleMatch[1].toLowerCase()
    : (attrStr.match(/align\s*=\s*["']?(left|right|center|justify)/i)?.[1]?.toLowerCase());
  if (!raw) return undefined;
  if (raw === 'right') return AlignmentType.RIGHT;
  if (raw === 'center') return AlignmentType.CENTER;
  if (raw === 'justify') return AlignmentType.JUSTIFIED;
  return AlignmentType.LEFT;
}

function getAttr(attrStr, attrName) {
  if (!attrStr) return '';
  const re = new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i');
  const m = attrStr.match(re);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
}

function parseStyleFormatting(attrStr = '', inherited = {}) {
  const style = getAttr(attrStr, 'style') || attrStr;
  const out = { ...inherited };
  if (/font-weight\s*:\s*(bold|[6-9]\d\d)/i.test(style)) out.bold = true;
  if (/font-weight\s*:\s*(normal|[1-4]\d\d)/i.test(style)) out.bold = false;
  if (/font-style\s*:\s*italic/i.test(style)) out.italics = true;
  if (/text-decoration[^;]*underline/i.test(style)) out.underline = true;

  const fsMatch = style.match(/font-size\s*:\s*(\d+(?:\.\d+)?)\s*(px|pt)/i);
  if (fsMatch) {
    const val = parseFloat(fsMatch[1]);
    const unit = fsMatch[2].toLowerCase();
    // 1 px ~ 0.75 pt; docx size is in half-points
    const pt = unit === 'pt' ? val : val * 0.75;
    if (pt >= 7 && pt <= 48) {
      out.size = Math.round(pt * 2);
    }
  }
  return out;
}

function parseTextIndentTwips(attrStr = '') {
  const style = getAttr(attrStr, 'style') || attrStr;
  const m = style.match(/text-indent\s*:\s*(\d+(?:\.\d+)?)\s*(px|pt)/i);
  if (!m) return undefined;
  const val = parseFloat(m[1]);
  const pt = m[2].toLowerCase() === 'pt' ? val : val * 0.75;
  return pt > 0 ? Math.round(pt * 20) : undefined;
}

function parseHtmlTree(html) {
  const root = { type: 'element', tag: 'root', attrs: '', children: [] };
  const stack = [root];

  const cleaned = String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '');

  const bodyMatch = cleaned.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const src = bodyMatch ? bodyMatch[1] : cleaned;

  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^>"']*(?:"[^"]*"|'[^']*')?)*?)\s*(\/?)>|([^<]+)/g;
  let match;
  while ((match = tokenRe.exec(src)) !== null) {
    const isClose = Boolean(match[1]);
    const rawTag = match[2];
    const attrs = match[3] || '';
    const selfClose = Boolean(match[4]);
    const textPart = match[5];

    if (textPart !== undefined) {
      stack[stack.length - 1].children.push({ type: 'text', text: textPart });
      continue;
    }

    const tag = rawTag.toLowerCase();
    if (isClose) {
      // Находим ближайший открытый тег в стеке (не даём ломаться при лишних </div>/</b>)
      let foundIdx = -1;
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === tag) {
          foundIdx = i;
          break;
        }
      }
      if (foundIdx !== -1) {
        stack.length = foundIdx;
      }
      continue;
    }

    const el = { type: 'element', tag, attrs, children: [] };
    stack[stack.length - 1].children.push(el);
    if (!selfClose && !VOID_TAGS.has(tag)) {
      stack.push(el);
    }
  }

  return root;
}

function collectInlineRunsFromNodes(nodes, inheritedFmt = {}, outRuns = []) {
  for (const node of nodes || []) {
    if (node.type === 'text') {
      const clean = decodeHtmlEntities(node.text).replace(/[\r\n\t]+/g, ' ');
      if (clean) {
        outRuns.push(new TextRun({
          text: clean,
          bold: inheritedFmt.bold || undefined,
          italics: inheritedFmt.italics || undefined,
          underline: inheritedFmt.underline ? {} : undefined,
          font: 'Times New Roman',
          size: inheritedFmt.size || 22
        }));
      }
      continue;
    }

    const tag = node.tag;
    if (tag === 'br') {
      outRuns.push(new TextRun({ break: 1 }));
      continue;
    }

    const nextFmt = { ...inheritedFmt };
    if (tag === 'b' || tag === 'strong') nextFmt.bold = true;
    else if (tag === 'i' || tag === 'em') nextFmt.italics = true;
    else if (tag === 'u') nextFmt.underline = true;

    const styledFmt = parseStyleFormatting(node.attrs, nextFmt);
    collectInlineRunsFromNodes(node.children, styledFmt, outRuns);
  }
  return outRuns;
}

function trimEdgeSpaceRuns(runs) {
  if (!runs.length) return [];
  // Убираем чисто пробельные края, не трогая TextRun с break
  const copy = [...runs];
  while (copy.length && copy[0].options && typeof copy[0].options.text === 'string' && !copy[0].options.text.trim()) {
    copy.shift();
  }
  while (copy.length && copy[copy.length - 1].options && typeof copy[copy.length - 1].options.text === 'string' && !copy[copy.length - 1].options.text.trim()) {
    copy.pop();
  }
  return copy;
}

export function parseInlineRuns(htmlSnippet) {
  if (!htmlSnippet) return [new TextRun('')];
  const tree = parseHtmlTree(htmlSnippet);
  const runs = trimEdgeSpaceRuns(collectInlineRunsFromNodes(tree.children));
  return runs.length ? runs : [new TextRun('')];
}

function hasBlockDescendants(nodes) {
  for (const n of nodes || []) {
    if (n.type === 'element' && BLOCK_TAGS.has(n.tag)) return true;
  }
  return false;
}

function collectPlainText(node) {
  if (!node) return '';
  if (node.type === 'text') return decodeHtmlEntities(node.text);
  return (node.children || []).map(collectPlainText).join(' ');
}

function tableNodeToDocx(tableNode) {
  const trNodes = [];
  function gatherRows(children) {
    for (const ch of children || []) {
      if (ch.type !== 'element') continue;
      if (ch.tag === 'tr') trNodes.push(ch);
      else if (ch.tag === 'thead' || ch.tag === 'tbody' || ch.tag === 'tfoot') gatherRows(ch.children);
    }
  }
  gatherRows(tableNode.children);

  const tableText = collectPlainText(tableNode);
  const styleAttr = getAttr(tableNode.attrs, 'style');
  const borderAttr = getAttr(tableNode.attrs, 'border');
  const isSignatureTable =
    /signature|signatures/i.test(tableNode.attrs || '') ||
    /border\s*:\s*none|border\s*:\s*0/i.test(styleAttr) ||
    borderAttr === '0' ||
    /подписи\s+сторон|заказчик:[\s\S]*подрядчик:/i.test(tableText);
  const borders = isSignatureTable ? CELL_BORDERS_NONE : CELL_BORDERS_ALL;

  const rows = [];
  for (const tr of trNodes) {
    const cells = [];
    for (const cNode of tr.children || []) {
      if (cNode.type !== 'element' || (cNode.tag !== 'td' && cNode.tag !== 'th')) continue;
      const isTh = cNode.tag === 'th';
      const baseFmt = parseStyleFormatting(cNode.attrs, isTh ? { bold: true, size: 20 } : { size: 20 });
      const align = parseAlignmentFromAttributes(cNode.attrs) || (isTh ? AlignmentType.CENTER : AlignmentType.LEFT);
      const colspan = parseInt(getAttr(cNode.attrs, 'colspan') || '1', 10);

      const cellBlocks = nodesToDocxBlocks(cNode.children, baseFmt, { defaultAlign: align, allowTables: false });
      const cellParagraphs = cellBlocks.filter(b => b instanceof Paragraph);
      if (!cellParagraphs.length) {
        cellParagraphs.push(new Paragraph({ children: [new TextRun('')], alignment: align }));
      }

      const cellProps = {
        borders,
        margins: CELL_PADDING,
        children: cellParagraphs
      };
      if (colspan > 1) {
        cellProps.columnSpan = colspan;
      }
      if (isSignatureTable) {
        cellProps.width = { size: 50, type: WidthType.PERCENTAGE };
      }
      cells.push(new TableCell(cellProps));
    }
    if (cells.length > 0) {
      rows.push(new TableRow({ children: cells }));
    }
  }

  if (!rows.length) return [];
  return [
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows
    }),
    new Paragraph({ text: '' })
  ];
}

function flexRowToBorderlessTable(divNode, inheritedFmt) {
  const cols = (divNode.children || []).filter(ch => ch.type === 'element');
  if (cols.length < 2) return null;
  const colPct = Math.floor(100 / cols.length);
  const cells = cols.map(colNode => {
    const colFmt = parseStyleFormatting(colNode.attrs, inheritedFmt);
    const align = parseAlignmentFromAttributes(colNode.attrs) || AlignmentType.LEFT;
    const blocks = nodesToDocxBlocks(colNode.children, colFmt, { defaultAlign: align, allowTables: false });
    const paras = blocks.filter(b => b instanceof Paragraph);
    if (!paras.length) paras.push(new Paragraph({ children: [new TextRun('')], alignment: align }));
    return new TableCell({
      borders: CELL_BORDERS_NONE,
      margins: CELL_PADDING_COMPACT,
      width: { size: colPct, type: WidthType.PERCENTAGE },
      children: paras
    });
  });
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [new TableRow({ children: cells })]
  });
}

function nodesToDocxBlocks(nodes, inheritedFmt = {}, opts = {}) {
  const blocks = [];
  let inlineBuf = [];

  const flushInline = (align, indentTwips, spacingBefore = 50, spacingAfter = 50) => {
    if (!inlineBuf.length) return;
    const runs = trimEdgeSpaceRuns(collectInlineRunsFromNodes(inlineBuf, inheritedFmt));
    inlineBuf = [];
    if (!runs.length) return;
    blocks.push(new Paragraph({
      children: runs,
      alignment: align ?? opts.defaultAlign,
      indent: indentTwips ? { firstLine: indentTwips } : undefined,
      spacing: { before: spacingBefore, after: spacingAfter }
    }));
  };

  for (const node of nodes || []) {
    if (node.type === 'text' || !BLOCK_TAGS.has(node.tag)) {
      inlineBuf.push(node);
      continue;
    }

    flushInline();
    const tag = node.tag;

    if (tag === 'table') {
      if (opts.allowTables !== false) {
        blocks.push(...tableNodeToDocx(node));
      } else {
        const txt = collectPlainText(node).replace(/\s+/g, ' ').trim();
        if (txt) {
          blocks.push(new Paragraph({
            children: [new TextRun({ text: txt, font: 'Times New Roman', size: inheritedFmt.size || 20 })]
          }));
        }
      }
      continue;
    }

    if (tag === 'hr') {
      blocks.push(new Paragraph({
        text: '',
        border: { bottom: { color: '999999', space: 1, style: BorderStyle.SINGLE, size: 6 } },
        spacing: { before: 80, after: 80 }
      }));
      continue;
    }

    if (tag === 'ul' || tag === 'ol') {
      let idx = 1;
      for (const li of node.children || []) {
        if (li.type !== 'element' || li.tag !== 'li') continue;
        const prefix = tag === 'ol' ? `${idx++}. ` : '• ';
        const liFmt = parseStyleFormatting(li.attrs, inheritedFmt);
        const runs = trimEdgeSpaceRuns(collectInlineRunsFromNodes(li.children, liFmt));
        if (runs.length) {
          blocks.push(new Paragraph({
            children: [new TextRun({ text: prefix, font: 'Times New Roman', size: liFmt.size || 22, bold: true }), ...runs],
            indent: { left: 360 },
            spacing: { before: 40, after: 40 }
          }));
        }
      }
      continue;
    }

    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      const hSize = level === 1 ? 30 : level === 2 ? 28 : 24;
      const hFmt = parseStyleFormatting(node.attrs, { ...inheritedFmt, bold: true, size: hSize });
      const align = parseAlignmentFromAttributes(node.attrs) || AlignmentType.CENTER;
      const runs = trimEdgeSpaceRuns(collectInlineRunsFromNodes(node.children, hFmt));
      if (runs.length) {
        blocks.push(new Paragraph({
          children: runs,
          alignment: align,
          spacing: { before: 160, after: 100 }
        }));
      }
      continue;
    }

    if (tag === 'p' || tag === 'blockquote') {
      const pFmt = parseStyleFormatting(node.attrs, inheritedFmt);
      const align = parseAlignmentFromAttributes(node.attrs) || opts.defaultAlign;
      const indentTwips = parseTextIndentTwips(node.attrs);
      const runs = trimEdgeSpaceRuns(collectInlineRunsFromNodes(node.children, pFmt));
      blocks.push(new Paragraph({
        children: runs.length ? runs : [new TextRun('')],
        alignment: align,
        indent: indentTwips ? { firstLine: indentTwips } : undefined,
        spacing: { before: 60, after: 60 }
      }));
      continue;
    }

    // Контейнеры (div, section, article, header, footer, pre)
    const styleStr = getAttr(node.attrs, 'style');
    const nextFmt = parseStyleFormatting(node.attrs, inheritedFmt);
    const align = parseAlignmentFromAttributes(node.attrs) || opts.defaultAlign;

    if (opts.allowTables !== false && /display\s*:\s*flex/i.test(styleStr)) {
      const flexTbl = flexRowToBorderlessTable(node, nextFmt);
      if (flexTbl) {
        blocks.push(flexTbl);
        blocks.push(new Paragraph({ text: '', spacing: { before: 0, after: 60 } }));
        continue;
      }
    }

    if (hasBlockDescendants(node.children)) {
      blocks.push(...nodesToDocxBlocks(node.children, nextFmt, { ...opts, defaultAlign: align }));
    } else {
      const indentTwips = parseTextIndentTwips(node.attrs);
      const runs = trimEdgeSpaceRuns(collectInlineRunsFromNodes(node.children, nextFmt));
      if (runs.length) {
        blocks.push(new Paragraph({
          children: runs,
          alignment: align,
          indent: indentTwips ? { firstLine: indentTwips } : undefined,
          spacing: { before: 60, after: 60 }
        }));
      }
    }
  }

  flushInline();
  return blocks;
}

export async function htmlToDocxBuffer(htmlString, title = 'Документ') {
  if (!htmlString || typeof htmlString !== 'string') {
    const emptyDoc = new Document({
      sections: [{
        children: [new Paragraph({ children: [new TextRun({ text: title || 'Документ', bold: true, font: 'Times New Roman', size: 24 })] })]
      }]
    });
    return await Packer.toBuffer(emptyDoc);
  }

  const tree = parseHtmlTree(htmlString);
  const docChildren = nodesToDocxBlocks(tree.children, { size: 22 }, { allowTables: true });

  if (docChildren.length === 0) {
    docChildren.push(new Paragraph({
      children: [new TextRun({ text: title || 'Документ', font: 'Times New Roman', size: 24, bold: true })]
    }));
  }

  const doc = new Document({
    sections: [{
      properties: {
        page: {
          margin: { top: 1134, right: 850, bottom: 1134, left: 1134 }
        }
      },
      children: docChildren
    }]
  });

  return await Packer.toBuffer(doc);
}
