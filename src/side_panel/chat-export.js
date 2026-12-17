// chat-export.js - 聊天消息导出功能（Word/PDF/Markdown/图片）
// 从 chat-manager.js 拆分，负责将助手消息导出为多种格式
// 主题说明：本文件所有字面色（docx TextRun、html2canvas/PDF 白底、导出 HTML 模板）恒为亮色纸张语义，
// 刻意不接扩展主题——导出物需在任意宿主环境保持白底可读，且多为 var() 无效上下文（对象字面量/canvas）。

import { showToast } from './utils.js';
import { formatMarkdown, tableRowCells, extractTableBlocks, renderSingleMermaid } from './markdown-render.js';
import { getMessageRawContent } from './message-dataset.js';
import { resolveExportFileName, normalizeExportMarkdown } from './export-filename.js';
import { loadPdfExportLibs, loadHtml2Canvas } from './libs-loader.js';
import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';

registerTranslations('zh', {
  chatExport: {
    exportFailed: '导出失败：{message}',
    pdfLibNotLoaded: 'PDF 库未加载，无法导出',
    noContent: '没有可导出的内容',
    imageLibNotLoaded: '图片库未加载，无法导出为图片',
    imagePlaceholder: '[图片: {name}]',
    canvasFailed: 'Canvas 转 DataURL 失败：{message}',
    svgLoadFailed: 'SVG 图片加载失败',
  },
});
registerTranslations('en', {
  chatExport: {
    exportFailed: 'Export failed: {message}',
    pdfLibNotLoaded: 'PDF library not loaded, cannot export',
    noContent: 'No content to export',
    imageLibNotLoaded: 'Image library not loaded, cannot export as image',
    imagePlaceholder: '[Image: {name}]',
    canvasFailed: 'Canvas to DataURL failed: {message}',
    svgLoadFailed: 'SVG image loading failed',
  },
});
import {
  Document, Packer, Paragraph, TextRun, HeadingLevel,
  Table, TableRow, TableCell, AlignmentType, WidthType, LevelFormat,
  BorderStyle, ImageRun, ExternalHyperlink, convertInchesToTwip
} from 'docx';

// 同一按钮的导出任务进行中时阻止重复触发
let exportInProgressMap = new Map();

// ====== Markdown → DOCX 解析器 ======

// Word/WPS 的默认正文字体（Calibri 等）不含 emoji 字形，emoji 直接混在普通
// run 中会显示为豆腐块或黑白符号。这里将 emoji 单独拆为独立 run 并指定系统
// emoji 字体，保证导出的 Word 与页面渲染效果一致。

/** 当前系统可用的 emoji 字体（macOS 用 Apple Color Emoji，Windows 用 Segoe UI Emoji） */
const EMOJI_FONT_NAME = /Mac|iPhone|iPad|iPod/i.test(
  typeof navigator !== 'undefined' ? navigator.userAgent : ''
) ? 'Apple Color Emoji' : 'Segoe UI Emoji';

/** emoji 字符序列：默认 emoji 呈现字符，或带变体选择符（FE0F）的图形字符；含 ZWJ 组合与肤色修饰符 */
const EMOJI_SEQUENCE_REGEX = new RegExp(
  // 国旗由两个「区域指示符」组成，必须整体匹配，拆开会丢失连字（显示成两个字母）
  '(?:\\p{Regional_Indicator}{2})'
  + '|(?:\\p{Emoji_Presentation}|\\p{Extended_Pictographic}\\uFE0F)'
  + '(?:[\\u{1F3FB}-\\u{1F3FF}]|\\u200D(?:\\p{Emoji_Presentation}|\\p{Extended_Pictographic}\\uFE0F))*',
  'gu'
);

// XML 1.0 不允许的控制字符（制表符、换行、回车合法）。文本里混进这些字符时，
// word/document.xml 会变成非良构 XML，微软 Word 报「文件内容有问题」直接拒开。
const XML_ILLEGAL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
// 孤立代理项（半个 surrogate pair）无法编码成合法 UTF-8，同样破坏 XML
const LONE_SURROGATE_REGEX = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * 清洗导出文本：剔除 XML 1.0 非法字符与孤立代理项
 * @param {string} text - 原始文本（可能来自模型输出、页面上下文、粘贴内容）
 * @returns {string} 可安全写入 w:t 的文本
 */
export function sanitizeDocxText(text) {
  if (text === undefined || text === null || text === '') return text;
  return String(text)
    .replace(XML_ILLEGAL_CHARS_REGEX, '')
    .replace(LONE_SURROGATE_REGEX, '\uFFFD');
}

// docx 9.x 的 DocProperties 每个实例自带 id 生成器（都从 1 开始），同一文档里
// 多张图片会写出重复的 wp:docPr id；Word 要求该 id 在文档内唯一，重复会报
// 「文件内容有问题」。通过 altText.id 显式传入自增 id 兜住。
let docxImageIdSeq = 0;

/** 取下一个图片 docPr id（同一文档内唯一） */
export function nextDocxImageId() {
  docxImageIdSeq += 1;
  return docxImageIdSeq;
}

// docx 只为准许的位图格式声明 content type。webp/avif 等格式的数据会被写成
// word/media/xxx.webp 却没有对应声明，微软 Word 判定包损坏直接拒开。
const DOCX_EMBEDDABLE_IMAGE_TYPES = new Set(['png', 'jpg', 'jpeg', 'gif', 'bmp']);

/**
 * 判断图片格式能否安全嵌入 docx
 * @param {string} type - 图片类型（如 png/jpeg/webp）
 * @returns {boolean} 可在 Word 中正常打开
 */
export function isDocxEmbeddableImageType(type) {
  return DOCX_EMBEDDABLE_IMAGE_TYPES.has(String(type || '').toLowerCase());
}

/**
 * 将纯文本转换为 TextRun 数组；emoji 段单独成 run 并指定 emoji 字体，
 * 避免在 Word/WPS 中因正文字体缺少 emoji 字形而渲染异常
 * @param {string} text - 纯文本（不含块级元素）
 * @param {object} [options] - TextRun 选项（bold/italics 等）
 * @returns {Array<TextRun>}
 */
export function createTextRuns(text, options = {}) {
  if (!text) return [];
  const runs = [];
  // 段内换行必须写成 w:br；直接塞进 w:t 的换行符会被 Word 当空白折叠掉（多行并成一行）
  const lines = String(text).split(/\r?\n/);
  lines.forEach((line, lineIdx) => {
    if (lineIdx > 0) runs.push(new TextRun({ ...options, break: 1 }));
    let lastIndex = 0;
    for (const match of line.matchAll(EMOJI_SEQUENCE_REGEX)) {
      if (match.index > lastIndex) {
        runs.push(new TextRun({ ...options, text: line.slice(lastIndex, match.index) }));
      }
      runs.push(new TextRun({ ...options, text: match[0], font: { name: EMOJI_FONT_NAME } }));
      lastIndex = match.index + match[0].length;
    }
    if (lastIndex < line.length) {
      runs.push(new TextRun({ ...options, text: line.slice(lastIndex) }));
    }
  });
  return runs;
}

/**
 * 解析行内 Markdown 格式为 TextRun 数组
 * 支持 **bold**, *italic*, `code`, [link](url), ![image](url)
 * @param {string} text - 行内文本（不含块级元素）
 * @returns {Array<TextRun|ExternalHyperlink|ImageRun>}
 */
export function parseInlineMarkdown(text) {
  if (!text) return [];

  // 正则匹配所有行内格式：粗体、斜体、行内代码、链接、图片
  const tokenRegex = /(\*\*(.+?)\*\*|(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)|__(.+?)__|(?<!_)_(?!_)(.+?)(?<!_)_(?!_)|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)|!\[([^\]]*)\]\(([^)]+)\))/;
  const result = [];

  let remaining = text;
  while (remaining.length > 0) {
    const match = remaining.match(tokenRegex);
    if (!match) {
      // 剩余全是纯文本
      result.push(...createTextRuns(remaining));
      break;
    }

    const idx = match.index;
    // 匹配前的纯文本
    if (idx > 0) {
      result.push(...createTextRuns(remaining.slice(0, idx)));
    }

    const fullMatch = match[1];
    if (match[2] !== undefined) {
      // **bold**
      result.push(...createTextRuns(match[2], { bold: true }));
    } else if (match[3] !== undefined) {
      // *italic*
      result.push(...createTextRuns(match[3], { italics: true }));
    } else if (match[4] !== undefined) {
      // __bold__
      result.push(...createTextRuns(match[4], { bold: true }));
    } else if (match[5] !== undefined) {
      // _italic_
      result.push(...createTextRuns(match[5], { italics: true }));
    } else if (match[6] !== undefined) {
      // `code`
      result.push(new TextRun({ text: match[6], font: 'Consolas', size: 20 }));
    } else if (match[7] !== undefined) {
      // [text](url)
      result.push(new ExternalHyperlink({
        children: [new TextRun({ text: match[7], style: 'Hyperlink' })],
        link: match[8]
      }));
    } else if (match[9] !== undefined) {
      // ![alt](url) - 图片
      const imgUrl = match[10];
      if (imgUrl.startsWith('data:')) {
        // data URL 图片可以嵌入
        try {
          const [header, base64] = imgUrl.split(',');
          const mimeMatch = header.match(/data:(image\/(\w+))/);
          if (mimeMatch && base64 && isDocxEmbeddableImageType(mimeMatch[2])) {
            // 解码 base64
            const binary = atob(base64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) {
              bytes[i] = binary.charCodeAt(i);
            }

            // 从原始字节解析图片尺寸，按像素计算 width/height
            // 注意：docx v9 的 transformation 接受像素值，库内部自动 *9525 转 EMU
            const imgType = mimeMatch[2]; // 'png', 'jpeg', etc.
            const dims = getImagePxDimensions(bytes, imgType);
            const maxWidthPx = 567; // ~5.9 inches at 96 DPI，适配 A4 页面

            let wPx = dims.width;
            let hPx = dims.height;
            if (wPx > maxWidthPx) {
              const ratio = maxWidthPx / wPx;
              wPx = Math.round(wPx * ratio);
              hPx = Math.round(hPx * ratio);
            }

            result.push(new ImageRun({
              data: bytes,
              transformation: { width: wPx, height: hPx },
              type: imgType,
              // id 必须全文档唯一，否则 Word 判定文件损坏
              altText: { id: nextDocxImageId(), name: match[9] || 'image' }
            }));
          } else {
            // 非 png/jpeg/gif/bmp：嵌进去会让 Word 报文件损坏，退化为文字占位
            result.push(new TextRun({ text: t('chatExport.imagePlaceholder', { name: match[9] || 'image' }), italics: true, color: '999999' }));
          }
        } catch (e) {
          logger.warn('[ChatExport] ImageRun create failed:', e.message);
          result.push(new TextRun({ text: t('chatExport.imagePlaceholder', { name: match[9] || 'image' }), italics: true, color: '999999' }));
        }
      } else {
        // 外部 URL 图片，用文字替代
        result.push(new TextRun({ text: t('chatExport.imagePlaceholder', { name: match[9] || imgUrl }), italics: true, color: '999999' }));
      }
    }

    remaining = remaining.slice(idx + fullMatch.length);
  }

  return result;
}

/**
 * 从图片字节数据解析像素尺寸（支持 PNG、JPEG）
 * @param {Uint8Array} bytes
 * @param {string} type - 'png' | 'jpeg' | 'jpg'
 * @returns {{ width: number, height: number }}
 */
function getImagePxDimensions(bytes, type) {
  if (type === 'png' && bytes.length > 24) {
    // PNG: bytes 16-19 = width, 20-23 = height (big-endian)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return {
      width: view.getUint32(16),
      height: view.getUint32(20)
    };
  }

  if ((type === 'jpeg' || type === 'jpg') && bytes.length > 100) {
    // JPEG: 扫描 SOF marker (0xFF 0xC0 ~ 0xFF 0xC3)
    let i = 2; // 跳过 SOI marker (0xFF 0xD8)
    while (i < bytes.length - 9) {
      if (bytes[i] === 0xFF) {
        const marker = bytes[i + 1];
        if (marker >= 0xC0 && marker <= 0xC3) {
          // SOF marker 找到：height 在 i+5 (2 bytes), width 在 i+7 (2 bytes)
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          return {
            height: view.getUint16(i + 5),
            width: view.getUint16(i + 7)
          };
        }
        // 跳过此段：长度字段在 i+2 (2 bytes, big-endian)
        i += 2 + ((bytes[i + 2] << 8) | bytes[i + 3]);
      } else {
        i++;
      }
    }
  }

  // 回退：默认 600x400 像素
  return { width: 600, height: 400 };
}

/**
 * 解析 Markdown 为 DOCX 元素数组
 * @param {string} markdown - 原始 Markdown 内容
 * @returns {Promise<Array>} DOCX children 数组
 */
export async function parseMarkdownToDocxChildren(markdown) {
  if (!markdown || !markdown.trim()) {
    return [new Paragraph({ children: [new TextRun({ text: '' })] })];
  }

  const children = [];
  // 先剔除 XML 非法字符，避免整份 document.xml 变成非良构 XML
  let content = sanitizeDocxText(markdown);

  // Step 1: 提取所有代码块，用占位符替换
  const codeBlocks = [];
  content = content.replace(/```(\w*)\n([\s\S]*?)```/g, (match, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push({ lang: lang || '', code: code.trimEnd() });
    return `\n\n%%CODEBLOCK_${idx}%%\n\n`;
  });

  // Step 2: 提取所有 HTML 表格，用占位符替换
  const htmlTables = [];
  content = content.replace(/<table[\s\S]*?<\/table>/gi, (match) => {
    const idx = htmlTables.length;
    htmlTables.push(match);
    return `\n\n%%HTMLTABLE_${idx}%%\n\n`;
  });

  // Step 3: 提取 Markdown 表格（GFM 外层竖线可选）
  const tableExtract = extractTableBlocks(content, 'MDTABLE');
  content = tableExtract.text;
  const mdTables = tableExtract.blocks.map(block => block.full);

  // Step 4: 按双换行分割为块
  const blocks = content.split(/\n{2,}/).filter(b => b.trim());

  for (const block of blocks) {
    const trimmed = block.trim();

    // 代码块占位符
    const cbMatch = trimmed.match(/^%%CODEBLOCK_(\d+)%%$/);
    if (cbMatch) {
      const { lang, code } = codeBlocks[parseInt(cbMatch[1])];
      const title = lang ? `${lang} code` : 'code';
      children.push(new Paragraph({
        children: [new TextRun({ text: title, bold: true, font: 'Consolas', size: 18 })]
      }));
      // 代码块每一行作为一个段落（保持格式）
      const codeLines = code.split('\n');
      for (const line of codeLines) {
        children.push(new Paragraph({
          children: [new TextRun({ text: line || ' ', font: 'Consolas', size: 18 })],
          spacing: { before: 0, after: 0, line: 240 },
          shading: { fill: 'F5F5F5' }
        }));
      }
      children.push(new Paragraph({ children: [new TextRun({ text: '' })] }));
      continue;
    }

    // HTML 表格占位符
    const htMatch = trimmed.match(/^%%HTMLTABLE_(\d+)%%$/);
    if (htMatch) {
      const htmlTable = htmlTables[parseInt(htMatch[1])];
      const rows = parseHtmlTable(htmlTable);
      if (rows.length > 0) {
        children.push(createDocxTable(rows));
        children.push(new Paragraph({ children: [new TextRun({ text: '' })] }));
      }
      continue;
    }

    // Markdown 表格占位符
    const mtMatch = trimmed.match(/^%%MDTABLE_(\d+)%%$/);
    if (mtMatch) {
      const mdTable = mdTables[parseInt(mtMatch[1])];
      const rows = parseMdTable(mdTable);
      children.push(createDocxTable(rows));
      children.push(new Paragraph({ children: [new TextRun({ text: '' })] }));
      continue;
    }

    // 标题
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2];
      const headingLevelMap = {
        1: HeadingLevel.HEADING_1,
        2: HeadingLevel.HEADING_2,
        3: HeadingLevel.HEADING_3,
        4: HeadingLevel.HEADING_4,
        5: HeadingLevel.HEADING_5,
        6: HeadingLevel.HEADING_6
      };
      children.push(new Paragraph({
        children: parseInlineMarkdown(headingText),
        heading: headingLevelMap[level] || HeadingLevel.HEADING_1,
        // 与页面 .markdown-body h1~h3 一致：标题下方浅灰细线
        border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'EAECEF' } }
      }));
      // 标题行后紧贴内容（单换行、无空行分隔）时输出为独立段落，避免内容被静默丢弃
      const headingRest = trimmed.slice(headingMatch[0].length).replace(/^\n+/, '').trim();
      if (headingRest) {
        children.push(new Paragraph({
          children: parseInlineMarkdown(headingRest),
          spacing: { before: 60, after: 60 }
        }));
      }
      continue;
    }

    // 水平分割线
    if (/^(---|\*\*\*|___)\s*$/.test(trimmed)) {
      children.push(new Paragraph({
        children: [],
        border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CCCCCC' } },
        spacing: { before: 200, after: 200 }
      }));
      continue;
    }

    // 无序列表（连续的行）
    if (/^[\-\*\+]\s+/.test(trimmed)) {
      const listItems = block.split(/\n(?=[\-\*\+]\s+)/);
      for (const item of listItems) {
        const itemText = item.replace(/^[\-\*\+]\s+/, '');
        children.push(new Paragraph({
          children: parseInlineMarkdown(itemText),
          bullet: { level: 0 },
          spacing: { before: 40, after: 40 }
        }));
      }
      continue;
    }

    // 有序列表（连续的行）
    if (/^\d+\.\s+/.test(trimmed)) {
      const listItems = block.split(/\n(?=\d+\.\s+)/);
      for (const item of listItems) {
        const itemText = item.replace(/^\d+\.\s+/, '');
        children.push(new Paragraph({
          children: parseInlineMarkdown(itemText),
          numbering: { reference: 'default', level: 0 },
          spacing: { before: 40, after: 40 }
        }));
      }
      continue;
    }

    // 引用块
    if (trimmed.startsWith('>')) {
      const quoteLines = block.split('\n').map(line => line.replace(/^>\s?/, '')).join('\n');
      children.push(new Paragraph({
        children: parseInlineMarkdown(quoteLines),
        indent: { left: convertInchesToTwip(0.5) },
        border: { left: { style: BorderStyle.SINGLE, size: 12, color: 'CCCCCC' } },
        spacing: { before: 60, after: 60 }
      }));
      continue;
    }

    // 普通段落（每个 block 独立成段：不做跨段合并，保持与页面一致的段落结构）
    const inlineChildren = parseInlineMarkdown(trimmed);
    children.push(new Paragraph({
      children: inlineChildren.length > 0 ? inlineChildren : createTextRuns(trimmed),
      spacing: { before: 60, after: 60 }
    }));
  }

  return children;
}

/**
 * 解析 HTML 表格为二维数组
 */
function parseHtmlTable(html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const rows = [];
  const trs = doc.querySelectorAll('tr');
  trs.forEach(tr => {
    const row = [];
    tr.querySelectorAll('th, td').forEach(cell => {
      row.push(cell.textContent.trim());
    });
    if (row.length > 0) rows.push(row);
  });
  return rows;
}

/**
 * 解析 Markdown 表格为二维数组
 */
function parseMdTable(md) {
  const lines = md.trim().split('\n');
  const rows = [];
  for (const line of lines) {
    // 跳过分隔行 (|---|---|)
    if (/^[\s\|:\-]+$/.test(line.replace(/\|/g, ''))) continue;
    // 按未转义竖线拆分（支持单元格内转义竖线与可选外层竖线）
    const cells = tableRowCells(line).map(c => c.trim());
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

/**
 * 根据二维数组创建 DOCX 表格
 */
function createDocxTable(rows) {
  if (rows.length === 0) return new Paragraph({ children: [] });

  const colCount = Math.max(...rows.map(r => r.length));
  // 百分比保留两位小数：Word 自身只写短小数，17 位浮点没有必要也不够稳妥
  const cellWidthPct = Math.round((100 / colCount) * 100) / 100;
  const tableRows = rows.map((row, rowIdx) => {
    const cells = [];
    for (let i = 0; i < colCount; i++) {
      const cellText = row[i] || '';
      cells.push(new TableCell({
        children: [new Paragraph({
          children: parseInlineMarkdown(cellText),
          spacing: { before: 40, after: 40 }
        })],
        shading: rowIdx === 0 ? { fill: 'F2F2F2' } : undefined,
        width: { size: cellWidthPct, type: WidthType.PERCENTAGE }
      }));
    }
    return new TableRow({ children: cells });
  });

  return new Table({
    rows: tableRows,
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.SINGLE, size: 1, color: 'DDDDDD' },
      bottom: { style: BorderStyle.SINGLE, size: 1, color: 'DDDDDD' },
      left: { style: BorderStyle.SINGLE, size: 1, color: 'DDDDDD' },
      right: { style: BorderStyle.SINGLE, size: 1, color: 'DDDDDD' },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: 'DDDDDD' },
      insideVertical: { style: BorderStyle.SINGLE, size: 1, color: 'DDDDDD' }
    }
  });
}

/**
 * 安全地将 canvas 转为 data URL（PNG 对大画布可能失败，自动降级为 JPEG）
 * @param {HTMLCanvasElement} canvas
 * @returns {{ dataUrl: string, format: string }} format 为 'PNG' 或 'JPEG'
 */
function safeCanvasToDataUrl(canvas) {
  // 优先使用 JPEG（体积更小），失败时降级为 PNG
  try {
    const jpgData = canvas.toDataURL('image/jpeg', 0.85);
    if (jpgData && jpgData.length > 100) {
      return { dataUrl: jpgData, format: 'JPEG' };
    }
  } catch (e) {
    logger.debug('[ChatExport] JPEG toDataURL failed, downgrade to PNG:', e.message);
  }

  // JPEG 失败 或数据异常小，降级为 PNG
  try {
    const pngData = canvas.toDataURL('image/png');
    return { dataUrl: pngData, format: 'PNG' };
  } catch (e) {
    // 最后尝试低质量 JPEG
    try {
      const jpgLowData = canvas.toDataURL('image/jpeg', 0.5);
      return { dataUrl: jpgLowData, format: 'JPEG' };
    } catch (e2) {
      throw new Error(t('chatExport.canvasFailed', { message: e2.message }));
    }
  }
}

/**
 * 在容器中渲染所有 mermaid 图表（异步）
 * @param {HTMLElement} container - 包含 .mermaid 元素的容器
 */
export async function renderMermaidInContainer(container) {
  if (typeof mermaid === 'undefined') return;

  const mermaidElements = container.querySelectorAll('.mermaid');
  if (mermaidElements.length === 0) return;

  for (const el of mermaidElements) {
    // 跳过已渲染的（已有 SVG 子元素）
    if (el.querySelector('svg')) continue;
    // 复用主渲染路径：失败时自动修复一次源码再重试
    // 语法错误属用户内容问题，与聊天渲染一致只打 debug，避免进扩展「错误」页
    const result = await renderSingleMermaid(el);
    if (!result.success) {
      logger.debug('[SidePanel] exporthour mermaid render failed:', result.detail);
    }
  }
}

/**
 * 检测 SVG 是否来自 Mermaid 类图（classDiagram）
 * 类图的 foreignObject 含多行文本，需特殊处理避免文字重叠
 */
function isClassDiagramSvg(svg) {
  const mermaidContainer = svg.closest('.mermaid');
  if (!mermaidContainer) return false;
  const rawCode = mermaidContainer.getAttribute('data-raw-code');
  if (!rawCode) return false;
  try {
    const decoded = decodeURIComponent(rawCode);
    return /^\s*classDiagram/im.test(decoded);
  } catch (e) {
    return false;
  }
}

/**
 * 将类图 SVG 中的 foreignObject 转换为 <text> 元素
 *
 * Mermaid 类图的 foreignObject 通过 transform 属性定位（非 x/y），
 * 且每个标签是独立的 foreignObject（非多行合并）。
 * 转换时必须复制 transform 属性，否则所有文字堆叠在原点。
 */
function convertClassDiagramForeignObjects(svgClone) {
  const foreignObjects = svgClone.querySelectorAll('foreignObject');
  foreignObjects.forEach(fo => {
    const div = fo.querySelector('div');
    if (!div) {
      fo.remove();
      return;
    }
    const span = div.querySelector('span');
    const targetEl = span || div;
    const textContent = targetEl.textContent.trim();
    if (!textContent) {
      fo.remove();
      return;
    }

    const foW = parseFloat(fo.getAttribute('width')) || 100;
    const foH = parseFloat(fo.getAttribute('height')) || 30;
    const transform = fo.getAttribute('transform');

    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    // foreignObject 无 x/y 属性，文字居中于其自身宽高内
    text.setAttribute('x', String(foW / 2));
    text.setAttribute('y', String(foH / 2));
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('dominant-baseline', 'central');
    // 复制 transform 属性（类图标签通过 transform 定位，非 x/y）
    if (transform) {
      text.setAttribute('transform', transform);
    }
    // 复制 span 的 class 属性，保留 CSS 样式（nodeLabel、classTitle 等）
    const spanClass = span ? span.getAttribute('class') : '';
    if (spanClass) {
      text.setAttribute('class', spanClass);
    }
    text.textContent = textContent;

    fo.parentNode.replaceChild(text, fo);
  });
}

/**
 * 将容器中的 SVG 元素转换为 base64 图片（Word 不支持 SVG，html2canvas 也无法正确处理 SVG）
 * @param {HTMLElement} container
 */
export async function convertSvgsToImages(container) {
  const svgElements = container.querySelectorAll('svg');
  if (svgElements.length === 0) return;

  for (const svg of svgElements) {
    try {
      const svgClone = svg.cloneNode(true);

      // 类图（classDiagram）的 foreignObject 含多行文本，转单个 text 会重叠
      // 仅对类图展开 <switch> 让 mermaid 的 <text> 降级元素生效，其他图保持原有转换
      if (isClassDiagramSvg(svg)) {
        convertClassDiagramForeignObjects(svgClone);
      } else {
        // 将 foreignObject 转为 text 元素，避免 canvas 污染导致 toDataURL 失败
        // 同时保留文字内容，确保图表标签不丢失
        const foreignObjects = svgClone.querySelectorAll('foreignObject');
        foreignObjects.forEach(fo => {
          const div = fo.querySelector('div');
          if (!div) return;

          const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          const foX = parseFloat(fo.getAttribute('x')) || 0;
          const foY = parseFloat(fo.getAttribute('y')) || 0;
          const foW = parseFloat(fo.getAttribute('width')) || 100;
          const foH = parseFloat(fo.getAttribute('height')) || 30;

          // 获取 div 的样式
          const divStyle = window.getComputedStyle(div);
          const span = div.querySelector('span');
          const targetEl = span || div;
          const elStyle = window.getComputedStyle(targetEl);

          text.textContent = targetEl.textContent.trim();
          text.setAttribute('x', String(foX + foW / 2));
          text.setAttribute('y', String(foY + foH / 2));
          text.setAttribute('text-anchor', 'middle');
          text.setAttribute('dominant-baseline', 'central');
          text.setAttribute('fill', elStyle.color || '#333');
          text.setAttribute('font-family', elStyle.fontFamily || 'sans-serif');
          text.setAttribute('font-size', elStyle.fontSize || '14px');
          if (elStyle.fontWeight === 'bold' || parseInt(elStyle.fontWeight) >= 600) {
            text.setAttribute('font-weight', 'bold');
          }

          fo.parentNode.replaceChild(text, fo);
        });
      }

      // 优先从 viewBox 获取尺寸（mermaid SVG 必有 viewBox）
      const viewBox = svg.getAttribute('viewBox');
      let width, height;
      if (viewBox) {
        const parts = viewBox.split(/\s+/);
        width = Math.ceil(parseFloat(parts[2]));
        height = Math.ceil(parseFloat(parts[3]));
      } else {
        const box = svg.getBoundingClientRect();
        width = Math.ceil(box.width || svg.getAttribute('width') || 300);
        height = Math.ceil(box.height || svg.getAttribute('height') || 200);
      }

      const serializer = new XMLSerializer();
      const svgString = serializer.serializeToString(svgClone);
      const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);

      const img = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error(t('chatExport.svgLoadFailed')));
        image.src = url;
      });

      const canvas = document.createElement('canvas');
      canvas.width = width * 2;
      canvas.height = height * 2;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.scale(2, 2);
      // 填充白色背景，避免 JPEG 导出时透明区域变黑
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, width, height);

      const { dataUrl, format } = safeCanvasToDataUrl(canvas);
      URL.revokeObjectURL(url);

      const imgTag = document.createElement('img');
      imgTag.src = dataUrl;
      imgTag.style.cssText = `max-width:100%;width:${width}px;height:auto;`;
      svg.parentNode.replaceChild(imgTag, svg);
    } catch (e) {
      logger.warn('[SidePanel] SVG rotationimage failed:', e.name, e.message);
    }
  }
}

export function setExportButtonLoading(exportBtn, type, exportDropdown) {
  if (!exportBtn) return;

  const btnKey = exportBtn.dataset.exportBtnKey || Date.now().toString();
  exportBtn.dataset.exportBtnKey = btnKey;

  // 保存原始 SVG 图标
  const originalSvg = exportBtn.querySelector('svg');
  const originalSvgHTML = originalSvg ? originalSvg.outerHTML : '';

  exportInProgressMap.set(btnKey, {
    originalSvgHTML: originalSvgHTML,
    timer: null,
    dropdown: exportDropdown || null
  });

  // 替换图标为 loading spinner
  if (originalSvg) {
    originalSvg.outerHTML = `
      <svg viewBox="0 0 24 24" fill="none" style="animation: spin 0.8s linear infinite; width: 18px; height: 18px; flex-shrink: 0;">
        <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="31.4" stroke-dashoffset="10" opacity="0.25"/>
        <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="31.4" stroke-dashoffset="10"/>
      </svg>
    `;
  }

  exportBtn.disabled = true;
  exportBtn.style.opacity = '0.6';
  exportBtn.style.transition = 'all 0.3s ease';
}

export function setExportButtonSuccess(exportBtn, type) {
  if (!exportBtn) return;

  const btnKey = exportBtn.dataset.exportBtnKey;
  const state = btnKey ? exportInProgressMap.get(btnKey) : null;

  // 关闭下拉菜单
  const dropdown = state && state.dropdown;
  if (dropdown) {
    dropdown.classList.remove('show');
  }

  if (state && state.timer) clearTimeout(state.timer);

  // 恢复原始图标并启用按钮
  const currentSvg = exportBtn.querySelector('svg');
  if (currentSvg && state && state.originalSvgHTML) {
    currentSvg.outerHTML = state.originalSvgHTML;
  }
  exportBtn.disabled = false;
  exportBtn.style.opacity = '1';
  exportBtn.style.transition = 'all 0.3s ease';

  if (btnKey) {
    exportInProgressMap.delete(btnKey);
  }
}

export function resetExportButton(exportBtn) {
  if (!exportBtn) return;

  const btnKey = exportBtn.dataset.exportBtnKey;
  const state = btnKey ? exportInProgressMap.get(btnKey) : null;

  // 关闭下拉菜单
  const dropdown = state && state.dropdown;
  if (dropdown) {
    dropdown.classList.remove('show');
  }

  if (state && state.timer) clearTimeout(state.timer);

  // 恢复原始图标并启用按钮
  const currentSvg = exportBtn.querySelector('svg');
  if (currentSvg && state && state.originalSvgHTML) {
    currentSvg.outerHTML = state.originalSvgHTML;
  }
  exportBtn.disabled = false;
  exportBtn.style.opacity = '1';
  exportBtn.style.transition = 'all 0.3s ease';

  if (btnKey) {
    exportInProgressMap.delete(btnKey);
  }
}

/**
 * 将 Markdown 中的 Mermaid 图表代码块预渲染为 data URL 图片
 * 返回替换后的 Markdown（mermaid 块变为 ![mermaid](data:image/png;base64,...)）
 * @param {string} markdownContent
 * @returns {Promise<string>}
 */
async function renderMermaidBlocksToImages(markdownContent) {
  if (typeof mermaid === 'undefined') return markdownContent;

  // 先检查是否包含 mermaid 代码块（与 formatMarkdown 使用相同的匹配逻辑）
  if (!/```mermaid/i.test(markdownContent)) return markdownContent;

  try {
    // 渲染全部 Markdown 为 HTML（让 formatMarkdown 处理 mermaid 块生成 .mermaid 容器）
    const htmlContent = formatMarkdown(markdownContent);

    const tempContainer = document.createElement('div');
    tempContainer.style.cssText = 'position:fixed;left:-9999px;top:-9999px;';
    tempContainer.innerHTML = htmlContent;
    document.body.appendChild(tempContainer);

    // 渲染 mermaid SVG 并转为 img
    await renderMermaidInContainer(tempContainer);
    await convertSvgsToImages(tempContainer);

    // 收集所有 mermaid 容器生成的 img 的 data URL（按 DOM 顺序）
    const mermaidContainers = tempContainer.querySelectorAll('.mermaid');
    const imgDataUrls = [];

    for (const container of mermaidContainers) {
      const img = container.querySelector('img');
      if (img && img.src && img.src.startsWith('data:')) {
        imgDataUrls.push(img.src);
      } else {
        imgDataUrls.push(null); // 渲染失败
      }
    }

    document.body.removeChild(tempContainer);

    if (imgDataUrls.length === 0) return markdownContent;

    // 用提取到的 data URL 替换 Markdown 中的 mermaid 代码块
    let idx = 0;
    const result = markdownContent.replace(/```\s*mermaid\s*[\r\n]+([\s\S]*?)```/gi, (match) => {
      const dataUrl = imgDataUrls[idx];
      idx++;
      if (dataUrl) {
        return `![mermaid](${dataUrl})`;
      }
      // 渲染失败则保留原代码块
      return match;
    });

    return result;
  } catch (e) {
    logger.warn('[ChatExport] Mermaid pre-render failed,will keep ascodeblock:', e.message);
    return markdownContent;
  }
}

/**
 * 构造导出用的 DOCX Document（聊天消息导出与工作区导出共用）
 *
 * 有序列表段落用的是 numbering:{ reference: 'default' }。docx 打包时才把
 * `{reference-instance}` 占位符替换成真实 numId；若 Document 没有声明同名
 * numbering config，占位符会原样写进 word/document.xml —— w:numId 变成
 * 非整数且指向不存在的 num 定义，微软 Word 判定文件损坏拒绝打开（WPS 等
 * 容错实现才打得开）。因此必须在这里声明 default 编号定义。
 * @param {Array} children - docx 块级元素数组
 * @returns {Document}
 */
export function createDocxDocument(children) {
  return new Document({
    styles: {
      default: {
        document: {
          run: {
            font: 'Calibri',
            size: 22 // 11pt = 22 half-points
          }
        },
        heading1: {
          run: { size: 40, bold: true, color: '333333' },
          paragraph: { spacing: { before: 320, after: 160 } }
        },
        heading2: {
          run: { size: 30, bold: true, color: '333333' },
          paragraph: { spacing: { before: 280, after: 120 } }
        },
        heading3: {
          run: { size: 26, bold: true, color: '333333' },
          paragraph: { spacing: { before: 240, after: 100 } }
        }
      }
    },
    // 有序列表（1. 2. 3.）依赖此定义，缺失会让 docx 留下未解析的 numId 占位符
    numbering: {
      config: [{
        reference: 'default',
        levels: [0, 1, 2].map((level) => ({
          level,
          format: LevelFormat.DECIMAL,
          text: '%' + (level + 1) + '.',
          alignment: AlignmentType.START,
          style: {
            paragraph: {
              indent: {
                left: convertInchesToTwip(0.25 * (level + 1)),
                hanging: convertInchesToTwip(0.25)
              }
            }
          }
        }))
      }]
    },
    sections: [{
      properties: {
        page: {
          margin: {
            top: convertInchesToTwip(1),
            right: convertInchesToTwip(1),
            bottom: convertInchesToTwip(1),
            left: convertInchesToTwip(1)
          }
        }
      },
      children
    }]
  });
}

export async function exportAssistantMessageToDocx(messageDiv, exportBtn, exportDropdown) {
  const btnKey = exportBtn.dataset.exportBtnKey;
  if (btnKey && exportInProgressMap.has(btnKey)) return;

  setExportButtonLoading(exportBtn, 'docx', exportDropdown);

  // 让浏览器先渲染 loading 状态
  requestAnimationFrame(() => {
    requestAnimationFrame(async () => {
  try {
    let markdownContent = messageDiv.dataset.rawMarkdown || getMessageRawContent(messageDiv) || '';

    if (!markdownContent) {
      const markdownBody = messageDiv.querySelector('.markdown-body');
      if (markdownBody) {
        markdownContent = markdownBody.innerText;
      } else {
        markdownContent = messageDiv.innerText;
      }
    }

    // 预渲染 Mermaid 图表为图片，替换 Markdown 中的 mermaid 代码块
    markdownContent = await renderMermaidBlocksToImages(markdownContent);

    // 解析 Markdown 为 DOCX 元素
    const children = await parseMarkdownToDocxChildren(markdownContent);

    // 创建 DOCX 文档（含有序列表编号定义）
    const doc = createDocxDocument(children);

    // 打包为 Blob（真正的 .docx OOXML 格式）
    const blob = await Packer.toBlob(doc);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    // 文件名带上回答开头的小标题（取不到则保持 word-<ts>.docx）
    link.download = resolveExportFileName(markdownContent, { kind: 'word', ext: 'docx' });
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setExportButtonSuccess(exportBtn, 'docx');
    logger.debug('[SidePanel] Word (docx) document export successful');
  } catch (error) {
    logger.error('[SidePanel] export Word failed:', error);
    showToast(t('chatExport.exportFailed', { message: error.message }), 'error');
    resetExportButton(exportBtn);
  }
  });
  });
}

export function exportAssistantMessageToPdf(messageDiv, exportBtn, exportDropdown) {
  const btnKey = exportBtn.dataset.exportBtnKey;
  if (btnKey && exportInProgressMap.has(btnKey)) return;

  setExportButtonLoading(exportBtn, 'pdf', exportDropdown);

  requestAnimationFrame(() => {
    requestAnimationFrame(async () => {
  try {
    const { jsPDF, html2canvas: html2canvasFunc } = await loadPdfExportLibs();

    if (!jsPDF || !html2canvasFunc) {
      showToast(t('chatExport.pdfLibNotLoaded'), 'error');
      resetExportButton(exportBtn);
      return;
    }

    let markdownContent = messageDiv.dataset.rawMarkdown || getMessageRawContent(messageDiv) || '';

    if (!markdownContent) {
      const markdownBody = messageDiv.querySelector('.markdown-body');
      if (markdownBody) {
        markdownContent = markdownBody.innerText;
      } else {
        markdownContent = messageDiv.innerText;
      }
    }

    const fileName = resolveExportFileName(markdownContent, { kind: 'pdf', ext: 'pdf' });

    const PDF_WIDTH = 595;
    const PDF_HEIGHT = 842;
    const PADDING = 40;
    const CONTENT_WIDTH = PDF_WIDTH - PADDING * 2;

    const container = document.createElement('div');
    container.style.cssText = `
      position: fixed;
      left: -9999px;
      top: -9999px;
      width: ${CONTENT_WIDTH}px;
      padding: ${PADDING}px;
      background: white;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
      font-size: 12px;
      line-height: 1.6;
      color: #333;
      box-sizing: border-box;
    `;

    const content = document.createElement('div');
    content.className = 'markdown-body';
    content.innerHTML = formatMarkdown(markdownContent);
    container.appendChild(content);

    document.body.appendChild(container);

    await renderMermaidInContainer(container);
    await convertSvgsToImages(container);

    const containerHeight = container.scrollHeight;
    const pageContentHeight = PDF_HEIGHT - PADDING * 2;
    const totalPages = Math.ceil(containerHeight / pageContentHeight);

    html2canvasFunc(container, {
      scale: 2,
      useCORS: true,
      logging: false,
      backgroundColor: '#ffffff',
      willReadFrequently: true
    }).then(canvas => {
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'px',
        format: [PDF_WIDTH, PDF_HEIGHT],
        compress: true
      });

      const canvasWidth = canvas.width;
      const canvasHeight = canvas.height;
      const scaleRatio = canvasHeight / containerHeight;
      const pageCanvasHeight = pageContentHeight * scaleRatio;

      for (let page = 0; page < totalPages; page++) {
        if (page > 0) {
          pdf.addPage();
        }

        const startY = page * pageCanvasHeight;
        const endY = Math.min(startY + pageCanvasHeight, canvasHeight);
        const pageHeight = endY - startY;

        const tempCanvas = document.createElement('canvas');
        tempCanvas.width = canvasWidth;
        tempCanvas.height = pageHeight;
        const tempCtx = tempCanvas.getContext('2d', { willReadFrequently: true });
        // 填充白色背景，避免 JPEG 透明区域变黑
        tempCtx.fillStyle = '#ffffff';
        tempCtx.fillRect(0, 0, tempCanvas.width, tempCanvas.height);
        tempCtx.drawImage(canvas, 0, startY, canvasWidth, pageHeight, 0, 0, canvasWidth, pageHeight);

        const { dataUrl: tempImgData, format: tempFormat } = safeCanvasToDataUrl(tempCanvas);
        
        const imgHeight = pageHeight / scaleRatio;
        pdf.addImage(tempImgData, tempFormat, 0, 0, PDF_WIDTH, imgHeight, undefined, 'FAST');
      }

      pdf.save(fileName);

      setExportButtonSuccess(exportBtn, 'pdf');

      document.body.removeChild(container);
      logger.debug('[SidePanel] PDF export successful:', fileName);
    }).catch(error => {
      logger.error('[SidePanel] PDF export failed:', error);
      showToast(t('chatExport.exportFailed', { message: error.message }), 'error');
      document.body.removeChild(container);
      resetExportButton(exportBtn);
    });
  } catch (error) {
    logger.error('[SidePanel] export PDF failed:', error);
    showToast(t('chatExport.exportFailed', { message: error.message }), 'error');
    resetExportButton(exportBtn);
  }
  });
  });
}

export function exportAssistantMessageToMarkdown(messageDiv, exportBtn, exportDropdown) {
  const btnKey = exportBtn.dataset.exportBtnKey;
  if (btnKey && exportInProgressMap.has(btnKey)) return;

  setExportButtonLoading(exportBtn, 'md', exportDropdown);

  // 让浏览器先渲染 loading 状态
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
  try {
    let markdownContent = messageDiv.dataset.rawMarkdown || getMessageRawContent(messageDiv) || '';

    if (!markdownContent) {
      const contentEl = messageDiv.querySelector('.assistant-message-content, .message-content');
      if (contentEl) {
        markdownContent = contentEl.innerText || contentEl.textContent || '';
      }
    }

    if (!markdownContent.trim()) {
      showToast(t('chatExport.noContent'), 'error');
      resetExportButton(exportBtn);
      return;
    }

    markdownContent = normalizeExportMarkdown(markdownContent);

    const fileName = resolveExportFileName(markdownContent, { kind: 'md', ext: 'md' });

    const blob = new Blob([markdownContent], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    setExportButtonSuccess(exportBtn, 'md');
    logger.debug('[SidePanel] Markdown export successful:', fileName);
  } catch (error) {
    logger.error('[SidePanel] export Markdown failed:', error);
    showToast(t('chatExport.exportFailed', { message: error.message }), 'error');
    resetExportButton(exportBtn);
  }
  });
  });
}

export function exportAssistantMessageToImage(messageDiv, exportBtn, exportDropdown) {
  const btnKey = exportBtn.dataset.exportBtnKey;
  if (btnKey && exportInProgressMap.has(btnKey)) return;

  setExportButtonLoading(exportBtn, 'image', exportDropdown);

  requestAnimationFrame(() => {
    requestAnimationFrame(async () => {
      let tempContainer = null;
      try {
        const html2canvasFunc = await loadHtml2Canvas();

        if (!html2canvasFunc) {
          showToast(t('chatExport.imageLibNotLoaded'), 'error');
          resetExportButton(exportBtn);
          return;
        }

        let markdownContent = messageDiv.dataset.rawMarkdown || getMessageRawContent(messageDiv) || '';

        if (!markdownContent) {
          const markdownBody = messageDiv.querySelector('.markdown-body');
          if (markdownBody) {
            markdownContent = markdownBody.innerText;
          } else {
            markdownContent = messageDiv.innerText;
          }
        }

        const fileName = resolveExportFileName(markdownContent, { kind: 'image', ext: 'jpg' });

        const MIN_EXPORT_WIDTH = 595;
        const actualWidth = Math.ceil(messageDiv.getBoundingClientRect().width);
        const exportWidth = Math.max(MIN_EXPORT_WIDTH, actualWidth);

        tempContainer = document.createElement('div');
        tempContainer.style.cssText = `
          position: fixed;
          left: -9999px;
          top: -9999px;
          width: ${exportWidth}px;
          padding: 40px;
          background: white;
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
          font-size: 14px;
          line-height: 1.6;
          color: #333;
          box-sizing: border-box;
        `;

        const content = document.createElement('div');
        content.className = 'markdown-body';
        content.innerHTML = formatMarkdown(markdownContent);
        tempContainer.appendChild(content);
        document.body.appendChild(tempContainer);

        await renderMermaidInContainer(tempContainer);
        await convertSvgsToImages(tempContainer);

        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

        const canvas = await html2canvasFunc(tempContainer, {
          scale: 2,
          useCORS: true,
          logging: false,
          backgroundColor: '#ffffff',
          willReadFrequently: true
        });

        const imgData = canvas.toDataURL('image/jpeg', 0.92);
        const link = document.createElement('a');
        link.href = imgData;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        setExportButtonSuccess(exportBtn, 'image');
        document.body.removeChild(tempContainer);
        tempContainer = null;
        logger.debug('[SidePanel] image export successful:', fileName);
      } catch (error) {
        logger.error('[SidePanel] export image failed:', error);
        showToast(t('chatExport.exportFailed', { message: error.message }), 'error');
        if (tempContainer && tempContainer.parentNode) {
          document.body.removeChild(tempContainer);
        }
        resetExportButton(exportBtn);
      }
    });
  });
}
