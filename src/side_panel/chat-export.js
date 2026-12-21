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

// 浏览器 Canvas 单边 / 总面积上限：超过后 canvas 会静默失效（drawImage 无输出、导出空白）
const MAX_CANVAS_SIDE = 32767;
const MAX_CANVAS_AREA = 268435456;
// 单次 html2canvas 调用最多渲染的设备像素高度：分片渲染避免一次分配超大画布卡死主线程
const MAX_SLICE_DEVICE_PX = 12288;

/** 让出主线程一轮，保证分片渲染期间 loading 动画与界面交互不被整段阻塞 */
function yieldToMainThread() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** 释放已用完的画布内存 */
function disposeCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * 创建仅含导出内容的隔离文档（隐藏 iframe），并把主文档样式表复制进去。
 * html2canvas 会克隆目标元素所在的整个 document：直接在主文档渲染时，
 * 会话里的历史消息、侧边栏等全部 DOM 都会被深拷贝并重新布局，
 * 会话越长导出越慢甚至卡死界面。把容器移进隔离文档后只克隆导出内容本身。
 * @returns {Promise<{iframe: HTMLIFrameElement, doc: Document}>}
 */
async function createIsolatedExportDocument() {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  // 视口尺寸与会话面板保持一致，避免媒体查询命中不同分支导致排版差异
  iframe.style.cssText = `position: fixed; left: -10000px; top: 0; width: ${Math.max(320, window.innerWidth)}px; height: ${Math.max(320, window.innerHeight)}px; border: 0; pointer-events: none;`;
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument;
  if (!doc) {
    iframe.remove();
    throw new Error('Failed to create export document');
  }

  // iframe 初始文档可能没有 doctype（quirks 模式）：这种模式下含 <img> 的段落行高/基线
  // 与主文档（标准模式）不一致，会导致实时测量出的切片高度比 html2canvas 克隆渲染时矮，
  // 尾部内容被裁掉。切到标准模式后再复制样式。
  if (doc.compatMode !== 'CSS1Compat') {
    doc.open();
    doc.write('<!DOCTYPE html><html><head></head><body></body></html>');
    doc.close();
  }

  // 只保留导出所需样式，不继承主题与页面其它 DOM（导出恒为亮色纸张语义）
  doc.head.innerHTML = '';
  doc.body.innerHTML = '';
  doc.body.style.margin = '0';
  doc.documentElement.removeAttribute('data-theme');

  const base = doc.createElement('base');
  base.href = document.baseURI;
  doc.head.appendChild(base);

  const waits = [];
  document.querySelectorAll('style, link[rel="stylesheet"]').forEach((el) => {
    if (el.tagName === 'STYLE') {
      const style = doc.createElement('style');
      style.textContent = el.textContent || '';
      doc.head.appendChild(style);
    } else if (el.getAttribute('href')) {
      const link = doc.createElement('link');
      link.rel = 'stylesheet';
      link.href = el.href;
      if (el.media) link.media = el.media;
      waits.push(new Promise((resolve) => {
        link.addEventListener('load', resolve, { once: true });
        link.addEventListener('error', resolve, { once: true });
      }));
      doc.head.appendChild(link);
    }
  });
  if (waits.length > 0) {
    await Promise.race([Promise.all(waits), new Promise((resolve) => setTimeout(resolve, 2000))]);
  }

  // html2canvas 1.4.1 无法正确绘制跨行的行内盒子：背景色块会错位并吞掉周围文字。
  // 行内 code 等带背景的小标签允许在单词中间换行，最容易跨行触发该问题；
  // 导出时把它们改成 inline-block 原子盒子（过长时在自身盒子内继续换行），
  // 既保留原有标签样式，又避免包含它们的段落出现文字缺失。
  const exportStyle = doc.createElement('style');
  exportStyle.textContent = `
    .markdown-body :not(pre) > code,
    .markdown-body :not(pre) > tt {
      display: inline-block;
      /* inline-block 的上下内边距会撑高所在行，用等量负外边距抵消，保持与行内盒一致的行高 */
      margin-top: -0.2em;
      margin-bottom: -0.2em;
    }
    .markdown-body :not(pre) > kbd,
    .markdown-body :not(pre) > mark {
      display: inline-block;
    }
  `;
  doc.head.appendChild(exportStyle);

  return { iframe, doc };
}

/** 将导出容器移入隔离文档：从文档原点开始布局，避免依赖负坐标定位 */
function mountContainerToExportDocument(doc, container) {
  doc.body.appendChild(container);
  container.style.position = 'absolute';
  container.style.left = '0';
  container.style.top = '0';
}

/**
 * 等待导出容器内所有图片完成加载/解码。
 * mermaid 图会先转成 <img src="data:...">；图片未解码时布局高度还是 0，
 * 此时测量到的块坐标/容器高度会偏小，而 html2canvas 渲染时会等图片加载后再按真实高度布局，
 * 导致后续内容（比如表格体和结尾段落）超出切片裁剪范围被截掉。导出前必须等图片就绪。
 */
async function waitForExportImages(container) {
  const images = Array.from(container.querySelectorAll('img'));
  await Promise.all(images.map((img) => new Promise((resolve) => {
    if (img.complete && img.naturalWidth > 0) {
      resolve();
      return;
    }
    let settleTimer = null;
    const done = () => {
      if (settleTimer) clearTimeout(settleTimer);
      resolve();
    };
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
    // 兜底：坏图或一直不触发事件时不能卡死导出
    settleTimer = setTimeout(done, 3000);
    if (typeof img.decode === 'function') {
      img.decode().then(done).catch(done);
    }
  })));
  // 让图片高度进入布局，确保后续读取到的都是含图片后的最终坐标
  container.getBoundingClientRect();
}

/**
 * 清理 html2canvas 克隆 DOM 时插入的空伪元素占位节点。
 * html2canvas 会把 ::before/::after 克隆成真实的 <html2canvaspseudoelement> 子节点塞进元素首尾；
 * 像 .markdown-body::before/::after（display:table; content:""）这类空占位会让原来的首/末子块
 * 不再命中 `.markdown-body > :first-child { margin-top:0 }` 等规则，导致克隆后的排版相对实时 DOM
 * 整体下移、高度变大，按实时坐标裁剪切片时就会把每片底部内容裁掉。空的伪元素本来就不绘制任何内容，
 * 直接移除即可让克隆布局与实时布局一致。
 */
function removeEmptyPseudoElements(clonedDoc) {
  const view = clonedDoc.defaultView;
  clonedDoc.querySelectorAll('html2canvaspseudoelement').forEach((el) => {
    if (el.textContent.trim() !== '') return;
    if (el.querySelector('img, svg, canvas, video')) return;
    const cs = view.getComputedStyle(el);
    if ((cs.backgroundImage && cs.backgroundImage !== 'none')
      || (cs.maskImage && cs.maskImage !== 'none')
      || (cs.webkitMaskImage && cs.webkitMaskImage !== 'none')) return;
    if (parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderLeftWidth) > 0) return;
    el.remove();
  });
}

/**
 * 渲染导出内容的一块纵向切片。
 * html2canvas 的 y/height 为克隆文档坐标系中的裁剪区域；切片容器挂在隔离文档原点 (0,0)，
 * 因此实时布局坐标可直接作为裁剪坐标使用，且只分配切片大小的画布。
 */
function renderExportSlice(html2canvasFunc, container, { scale, top, height }) {
  return html2canvasFunc(container, {
    scale,
    y: top,
    height,
    useCORS: true,
    logging: false,
    backgroundColor: '#ffffff',
    willReadFrequently: true,
    onclone: removeEmptyPseudoElements
  });
}

/**
 * 把导出内容按顶层块装箱成若干切片并逐片渲染。
 * 每片只把该片涉及的顶层块克隆到一个临时容器里交给 html2canvas：
 * - 画布只分配切片大小，不会触碰浏览器画布尺寸上限（超限会静默变空白）；
 * - html2canvas 每次遍历的 DOM 与切片大小成正比，长回答不会越导越慢；
 * - 片内仍是连续的原始兄弟节点，排版与整篇渲染一致。
 * 回调参数 globalTop / sliceHeight 为相对导出容器左上角的原始 CSS 像素坐标，
 * 便于调用方按全局坐标拼接图片或切分 PDF 页。
 * @param {Function} html2canvasFunc
 * @param {Document} doc - 隔离导出文档
 * @param {HTMLElement} container - 已挂载在隔离文档里的完整导出容器
 * @param {{scale: number, maxSliceCssHeight: number}} options
 * @param {(canvas: HTMLCanvasElement, globalTop: number, sliceHeight: number) => void} onSlice
 */
async function renderExportSlices(html2canvasFunc, doc, container, { scale, maxSliceCssHeight }, onSlice) {
  const containerRect = container.getBoundingClientRect();
  const content = container.querySelector(':scope > .markdown-body') || container.firstElementChild;
  if (!content) return;

  const blocks = Array.from(content.children)
    .map((el) => {
      const rect = el.getBoundingClientRect();
      return { el, top: rect.top - containerRect.top, bottom: rect.bottom - containerRect.top };
    })
    .filter((block) => block.bottom - block.top > 0.05);

  if (blocks.length === 0) return;

  // 先摘掉完整容器：html2canvas 每次都会克隆整个隔离文档，
  // 完整容器还挂着的话每片都要白克隆并布局一遍全文
  if (container.parentNode) {
    container.parentNode.removeChild(container);
  }

  // 连续的顶层块按高度装箱；单个超高块单独成片，渲染时再按片高裁切
  const groups = [];
  let i = 0;
  while (i < blocks.length) {
    const startTop = blocks[i].top;
    let j = i;
    let bottom = blocks[i].bottom;
    while (j + 1 < blocks.length
      && Math.max(bottom, blocks[j + 1].bottom) - startTop <= maxSliceCssHeight) {
      j++;
      bottom = Math.max(bottom, blocks[j].bottom);
    }
    groups.push({ start: i, end: j });
    i = j + 1;
  }

  for (const group of groups) {
    // 克隆容器外壳与 .markdown-body 层级，保持原有层级选择器与继承样式
    const subset = container.cloneNode(false);
    const subContent = content.cloneNode(false);
    for (let k = group.start; k <= group.end; k++) {
      subContent.appendChild(blocks[k].el.cloneNode(true));
    }
    subset.appendChild(subContent);
    doc.body.appendChild(subset);

    try {
      // 切片是克隆出来的新节点，其中的 <img> 需要重新解码后才能得到真实高度；
      // 不等它解码就测量，切片的裁剪高度会比 html2canvas 克隆渲染时矮，尾部内容会被裁掉
      await waitForExportImages(subset);
      const subRect = subset.getBoundingClientRect();
      const firstChild = subContent.children[0];
      const lastChild = subContent.children[subContent.children.length - 1];
      const firstRect = firstChild.getBoundingClientRect();
      const lastRect = lastChild.getBoundingClientRect();
      // 忽略容器内边距与首块外边距，只渲染首块顶部到末块底部的真实内容区
      const localTop = firstRect.top - subRect.top;
      const sliceHeight = lastRect.bottom - firstRect.top;
      const globalTop = blocks[group.start].top;

      if (sliceHeight <= maxSliceCssHeight) {
        const canvas = await renderExportSlice(html2canvasFunc, subset, { scale, top: localTop, height: sliceHeight });
        onSlice(canvas, globalTop, sliceHeight);
        disposeCanvas(canvas);
        await yieldToMainThread();
      } else {
        // 单个块本身超过一片高度：按片高继续裁切，遍历范围仍只限这一块
        for (let offset = 0; offset < sliceHeight; offset += maxSliceCssHeight) {
          const height = Math.min(maxSliceCssHeight, sliceHeight - offset);
          const canvas = await renderExportSlice(html2canvasFunc, subset, {
            scale,
            top: localTop + offset,
            height
          });
          onSlice(canvas, globalTop + offset, height);
          disposeCanvas(canvas);
          await yieldToMainThread();
        }
      }
    } finally {
      if (subset.parentNode) subset.parentNode.removeChild(subset);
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
      let container = null;
      let iframe = null;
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
        const RENDER_SCALE = 2;
        const pageContentHeight = PDF_HEIGHT - PADDING * 2;
        // 每片最多覆盖 8 页，同时受单次渲染画布高度上限约束
        const PAGES_PER_SLICE = 8;
        const maxSliceCssHeight = Math.min(
          pageContentHeight * PAGES_PER_SLICE,
          Math.floor(MAX_SLICE_DEVICE_PX / RENDER_SCALE)
        );

        container = document.createElement('div');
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

        // 移入隔离文档再渲染：html2canvas 只克隆导出内容，不再深拷贝整个会话 DOM
        const isolated = await createIsolatedExportDocument();
        iframe = isolated.iframe;
        mountContainerToExportDocument(isolated.doc, container);
        await waitForExportImages(container);

        const containerRect = container.getBoundingClientRect();
        const containerHeight = Math.ceil(containerRect.height);
        const containerWidth = Math.ceil(containerRect.width);
        const canvasWidth = Math.max(1, Math.round(containerWidth * RENDER_SCALE));
        const pageCanvasHeight = Math.max(1, Math.round(pageContentHeight * RENDER_SCALE));
        const totalPages = Math.max(1, Math.ceil(containerHeight / pageContentHeight));

        const pdf = new jsPDF({
          orientation: 'portrait',
          unit: 'px',
          format: [PDF_WIDTH, PDF_HEIGHT],
          compress: true
        });

        // 页画布按全局坐标流式拼接：切片可跨多页，一页也可由多个切片拼成
        let currentPageIdx = 0;
        let pageCanvas = null;
        let pageCtx = null;

        const createPageCanvas = () => {
          pageCanvas = document.createElement('canvas');
          pageCanvas.width = canvasWidth;
          pageCanvas.height = pageCanvasHeight;
          pageCtx = pageCanvas.getContext('2d', { willReadFrequently: true });
          // 填充白色背景，避免 JPEG 透明区域变黑
          pageCtx.fillStyle = '#ffffff';
          pageCtx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
        };

        const flushPage = () => {
          if (currentPageIdx > 0) {
            pdf.addPage();
          }
          if (pageCanvas) {
            const { dataUrl, format } = safeCanvasToDataUrl(pageCanvas);
            pdf.addImage(dataUrl, format, 0, 0, PDF_WIDTH, pageContentHeight, undefined, 'FAST');
            disposeCanvas(pageCanvas);
            pageCanvas = null;
            pageCtx = null;
          }
        };

        const drawSlice = (canvas, globalTop, sliceHeight) => {
          const scaleRatio = canvas.height / sliceHeight;
          let offset = 0;
          while (offset < sliceHeight - 0.001) {
            const globalY = globalTop + offset;
            const pageIdx = Math.min(totalPages - 1, Math.floor(globalY / pageContentHeight));
            // 跳过的页补成空白页，保证页码与整篇分页一致
            while (currentPageIdx < pageIdx) {
              if (!pageCanvas) createPageCanvas();
              flushPage();
              currentPageIdx++;
            }
            if (!pageCanvas) createPageCanvas();

            const pageY = globalY - currentPageIdx * pageContentHeight;
            const chunkCss = Math.min(sliceHeight - offset, pageContentHeight - pageY);
            if (!(chunkCss > 0)) break;
            const srcY = Math.round(offset * scaleRatio);
            const srcHeight = Math.max(0, Math.min(Math.round(chunkCss * scaleRatio), canvas.height - srcY));
            const destY = Math.round(pageY * RENDER_SCALE);
            const drawHeight = Math.min(srcHeight, pageCanvas.height - destY);
            if (drawHeight > 0) {
              pageCtx.drawImage(
                canvas,
                0, srcY, canvas.width, drawHeight,
                0, destY, pageCanvas.width, drawHeight
              );
            }
            offset += chunkCss;

            if (pageY + chunkCss >= pageContentHeight - 0.001) {
              flushPage();
              currentPageIdx++;
            }
          }
        };

        await renderExportSlices(
          html2canvasFunc,
          isolated.doc,
          container,
          { scale: RENDER_SCALE, maxSliceCssHeight },
          drawSlice
        );

        // 补齐末尾未落盘的页（如仅有底部内边距的尾页）
        while (currentPageIdx < totalPages) {
          if (!pageCanvas) createPageCanvas();
          flushPage();
          currentPageIdx++;
        }

        pdf.save(fileName);
        setExportButtonSuccess(exportBtn, 'pdf');
        logger.debug('[SidePanel] PDF export successful:', fileName);
      } catch (error) {
        logger.error('[SidePanel] export PDF failed:', error);
        showToast(t('chatExport.exportFailed', { message: error.message }), 'error');
        resetExportButton(exportBtn);
      } finally {
        if (container && container.parentNode) container.parentNode.removeChild(container);
        if (iframe && iframe.parentNode) iframe.parentNode.removeChild(iframe);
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
      let iframe = null;
      let finalCanvas = null;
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

        // 移入隔离文档再渲染：html2canvas 只克隆导出内容，不再深拷贝整个会话 DOM
        const isolated = await createIsolatedExportDocument();
        iframe = isolated.iframe;
        mountContainerToExportDocument(isolated.doc, tempContainer);
        await waitForExportImages(tempContainer);

        const containerRect = tempContainer.getBoundingClientRect();
        const containerHeight = Math.ceil(containerRect.height);
        const containerWidth = Math.ceil(containerRect.width) || exportWidth;

        // 图片导出受浏览器 canvas 单边/总面积上限约束：超长内容按上限等比降采样，整张一次渲染。
        // 不再分片拼接，避免切片边界/克隆布局误差导致下半部分内容缺失。
        // 预留约 1024px 单边和 16M 像素余量：html2canvas 克隆后的布局高度可能与实时 DOM 有细微差异。
        const MAX_IMAGE_SIDE = Math.max(1, MAX_CANVAS_SIDE - 1024);
        const MAX_IMAGE_AREA = Math.max(1, MAX_CANVAS_AREA - 16 * 1024 * 1024);
        const scale = Math.min(
          2,
          MAX_IMAGE_SIDE / Math.max(1, containerHeight),
          Math.sqrt(MAX_IMAGE_AREA / Math.max(1, containerWidth * containerHeight))
        );

        finalCanvas = await html2canvasFunc(tempContainer, {
          scale,
          useCORS: true,
          logging: false,
          backgroundColor: '#ffffff',
          willReadFrequently: true,
          onclone: removeEmptyPseudoElements
        });

        const imgData = finalCanvas.toDataURL('image/jpeg', 0.92);
        const link = document.createElement('a');
        link.href = imgData;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        setExportButtonSuccess(exportBtn, 'image');
        logger.debug('[SidePanel] image export successful:', fileName);
      } catch (error) {
        logger.error('[SidePanel] export image failed:', error);
        showToast(t('chatExport.exportFailed', { message: error.message }), 'error');
        resetExportButton(exportBtn);
      } finally {
        disposeCanvas(finalCanvas);
        if (tempContainer && tempContainer.parentNode) tempContainer.parentNode.removeChild(tempContainer);
        if (iframe && iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }
    });
  });
}
