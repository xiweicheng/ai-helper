// markdown-render.js - Markdown rendering utility functions
// 主题说明：live 渲染走 theme.css 的 [data-theme="dark"] .markdown-body 覆盖段（纯 CSS 变量，无需 JS）；
// 本文件的导出相关字面色（SVG sanitize fill / canvas 白底 / html2canvas 白底）恒为亮色纸张语义，
// 刻意不接主题——导出物（PNG/PDF/复制富文本）需在任意宿主环境保持白底可读，故保持字面量。

import DOMPurify from 'dompurify';
import { escapeHtml, showToast, copyToClipboard, checkFilesExistBatched } from './utils.js';
import { loadMermaid, loadHtml2Canvas, mermaidThemeConfig, withSvgSizeGuard } from './libs-loader.js';
import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';

registerTranslations('zh', {
  chat: {
    fileLinkTitle: '点击在工作目录中定位该文件',
    fileLinkFailed: '定位文件失败',
  },
  markdown: {
    copyCode: '复制代码',
    copyMdTableTitle: '复制 Markdown 表格\n按住 Ctrl/⌘ 点击复制富文本表格',
    downloadExcel: '下载 Excel',
    exportTableImage: '导出表格为图片',
    downloadFailed: '下载失败: {message}',
    unknownError: '未知错误',
    zoomIn: '放大',
    zoomOut: '缩小',
    reset: '重置',
    copyToClipboard: '复制到剪贴板',
    downloadImage: '下载图片',
    viewSource: '查看源代码',
    mermaidCopied: 'Mermaid 图表已复制到剪贴板！',
    autoDownloadChart: '已自动转为下载方式保存图表',
    copyFailed: '复制失败: {message}',
    copySourceTitle: '复制源代码',
    backToChart: '返回图表',
    codeBlockLabel: '代码块',
    codeLabel: '代码',
    copiedToClipboard: '{label}已复制到剪贴板',
    codeCopied: '代码已复制到剪贴板',
    copiedRichTable: '已复制富文本表格',
    copyRichTableFailed: '复制富文本表格失败',
    copyFailedShort: '复制失败',
    copiedMdTable: '已复制 Markdown 表格',
    imageExportLibMissing: '图片导出库未加载',
    tableImageExported: '表格图片已导出',
    exportImageFailed: '导出图片失败',
    canvasExportFailed: 'Canvas toDataURL 失败，无法导出图片',
    svgLoadFailed: 'SVG 图片加载失败: {message}',
  },
});

registerTranslations('en', {
  chat: {
    fileLinkTitle: 'Click to locate this file in the working directory',
    fileLinkFailed: 'Failed to locate file',
  },
  markdown: {
    copyCode: 'Copy code',
    copyMdTableTitle: 'Copy Markdown table\nCtrl/Cmd+click to copy rich-text table',
    downloadExcel: 'Download Excel',
    exportTableImage: 'Export table as image',
    downloadFailed: 'Download failed: {message}',
    unknownError: 'Unknown error',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    reset: 'Reset',
    copyToClipboard: 'Copy to clipboard',
    downloadImage: 'Download image',
    viewSource: 'View source',
    mermaidCopied: 'Mermaid chart copied to clipboard!',
    autoDownloadChart: 'Automatically switched to download to save the chart',
    copyFailed: 'Copy failed: {message}',
    copySourceTitle: 'Copy source code',
    backToChart: 'Back to chart',
    codeBlockLabel: 'Code block',
    codeLabel: 'Code',
    copiedToClipboard: '{label} copied to clipboard',
    codeCopied: 'Code copied to clipboard',
    copiedRichTable: 'Rich-text table copied',
    copyRichTableFailed: 'Failed to copy rich-text table',
    copyFailedShort: 'Copy failed',
    copiedMdTable: 'Markdown table copied',
    imageExportLibMissing: 'Image export library not loaded',
    tableImageExported: 'Table image exported',
    exportImageFailed: 'Failed to export image',
    canvasExportFailed: 'Canvas toDataURL failed, unable to export image',
    svgLoadFailed: 'SVG image load failed: {message}',
  },
});

const MAX_SVG_DIM = 2000;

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
    text.setAttribute('x', String(foW / 2));
    text.setAttribute('y', String(foH / 2));
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('dominant-baseline', 'central');
    if (transform) {
      text.setAttribute('transform', transform);
    }
    const spanClass = span ? span.getAttribute('class') : '';
    if (spanClass) {
      text.setAttribute('class', spanClass);
    }
    text.textContent = textContent;

    fo.parentNode.replaceChild(text, fo);
  });
}

/**
 * 清理 SVG 中可能导致 canvas 污染（tainted canvas）的元素
 * - 将 <foreignObject> 转换为 SVG <text> 元素（保留文字内容）
 * - 移除引用外部 http(s) 地址的 <image> 元素
 * - 移除引用外部 http(s) 地址的 <use> 元素
 * 注意：此函数会在临时 DOM 容器中处理克隆，不影响原始 SVG
 */
function sanitizeSvgForExport(svgElement) {
  const clone = svgElement.cloneNode(true);

  // 将克隆临时放入 DOM，以便 getComputedStyle 能正常工作
  const tempContainer = document.createElement('div');
  tempContainer.style.cssText = 'position:absolute;visibility:hidden;width:0;height:0;overflow:hidden;';
  tempContainer.appendChild(clone);
  document.body.appendChild(tempContainer);

  // 类图的 foreignObject 含多行文本，展开 <switch> 让 <text> 降级元素生效
  // 其他图保持原有 foreignObject → text 单行转换
  if (isClassDiagramSvg(svgElement)) {
    convertClassDiagramForeignObjects(clone);
  } else {
    // 将 <foreignObject> 转换为 SVG <text> 元素
    const foreignObjects = clone.querySelectorAll('foreignObject');
    foreignObjects.forEach(fo => {
      const div = fo.querySelector('div');
      if (!div) {
        fo.remove();
        return;
      }

      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      const foX = parseFloat(fo.getAttribute('x')) || 0;
      const foY = parseFloat(fo.getAttribute('y')) || 0;
      const foW = parseFloat(fo.getAttribute('width')) || 100;
      const foH = parseFloat(fo.getAttribute('height')) || 30;

      const span = div.querySelector('span');
      const targetEl = span || div;
      const elStyle = window.getComputedStyle(targetEl);

      text.textContent = targetEl.textContent.trim();
      text.setAttribute('x', String(foX + foW / 2));
      text.setAttribute('y', String(foY + foH / 2));
      text.setAttribute('text-anchor', 'middle');
      text.setAttribute('dominant-baseline', 'central');
      // 导出 SVG 文本回退填充色（纸张语义，恒亮，不接主题）
      text.setAttribute('fill', elStyle.color || '#333');
      text.setAttribute('font-family', elStyle.fontFamily || 'sans-serif');
      text.setAttribute('font-size', elStyle.fontSize || '14px');
      if (elStyle.fontWeight === 'bold' || parseInt(elStyle.fontWeight) >= 600) {
        text.setAttribute('font-weight', 'bold');
      }

      fo.parentNode.replaceChild(text, fo);
    });
  }

  // 移除引用外部 http(s) 地址的 <image> 元素
  const images = clone.querySelectorAll('image');
  images.forEach(el => {
    const href = el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '';
    if (/^https?:/i.test(href)) {
      el.remove();
    }
  });

  // 移除引用外部 http(s) 地址的 <use> 元素
  const uses = clone.querySelectorAll('use');
  uses.forEach(el => {
    const href = el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '';
    if (/^https?:/i.test(href)) {
      el.remove();
    }
  });

  // 从临时容器取出克隆并清理临时 DOM
  document.body.removeChild(tempContainer);
  return clone;
}

/**
 * 安全获取 SVG 渲染尺寸
 * 按优先级依次尝试：
 * 1. viewBox 属性（最可靠，始终是绝对像素尺寸）
 * 2. width/height 属性（用 parseFloat 解析，避免 baseVal.value 抛异常）
 * 3. getBoundingClientRect（对已渲染的 DOM 元素获取实际尺寸）
 * 4. 默认回退值 800×600
 */
function getSvgRenderSize(svgElement) {
  // 1. 优先从 viewBox 解析绝对像素尺寸
  const viewBox = svgElement.getAttribute('viewBox');
  if (viewBox) {
    const parts = viewBox.split(/[\s,]+/).map(parseFloat);
    if (parts.length === 4 && !isNaN(parts[2]) && !isNaN(parts[3]) && parts[2] > 0 && parts[3] > 0) {
      return { width: parts[2], height: parts[3] };
    }
  }

  // 2. 尝试用 parseFloat 解析 width/height 属性（纯字符串解析，不会抛异常）
  const attrWidth = parseFloat(svgElement.getAttribute('width'));
  const attrHeight = parseFloat(svgElement.getAttribute('height'));
  if (!isNaN(attrWidth) && !isNaN(attrHeight) && attrWidth > 0 && attrHeight > 0) {
    return { width: attrWidth, height: attrHeight };
  }

  // 3. 对已渲染的 DOM 元素，尝试获取实际渲染尺寸
  try {
    const rect = svgElement.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return { width: rect.width, height: rect.height };
    }
  } catch (e) { /* 忽略，继续回退 */ }

  // 4. 默认回退值
  return { width: 800, height: 600 };
}

/**
 * 将 canvas 安全转换为 data URL（带降级策略）
 */
function safeCanvasToDataUrl(canvas) {
  try {
    const pngData = canvas.toDataURL('image/png');
    if (pngData && pngData.length > 100) {
      return pngData;
    }
  } catch (e) {
    logger.debug('[SidePanel] PNG toDataURL failed,downgrade to JPEG:', e.message);
  }

  try {
    const jpgData = canvas.toDataURL('image/jpeg', 0.92);
    if (jpgData && jpgData.length > 100) {
      return jpgData;
    }
  } catch (e2) {
    logger.debug('[SidePanel] JPEG toDataURL  also failed:', e2.message);
  }

  throw new Error(t('markdown.canvasExportFailed'));
}

export function svgToPngDataUrl(svgElement) {
  return new Promise((resolve, reject) => {
    try {
      let { width: svgWidth, height: svgHeight } = getSvgRenderSize(svgElement);

      logger.debug('[SidePanel] svgToPngDataUrl size:', svgWidth, 'x', svgHeight);

      let scaleFactor = 2;
      if (svgWidth > MAX_SVG_DIM || svgHeight > MAX_SVG_DIM) {
        const ratio = Math.min(MAX_SVG_DIM / svgWidth, MAX_SVG_DIM / svgHeight);
        svgWidth = svgWidth * ratio;
        svgHeight = svgHeight * ratio;
        scaleFactor = 1.5;
      }

      const sanitizedSvg = sanitizeSvgForExport(svgElement);
      const svgData = new XMLSerializer().serializeToString(sanitizedSvg);
      const dataUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgData);

      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = function () {
        try {
          const padding = 10;
          const canvas = document.createElement('canvas');
          canvas.width = Math.ceil((svgWidth + padding * 2) * scaleFactor);
          canvas.height = Math.ceil((svgHeight + padding * 2) * scaleFactor);

          logger.debug('[SidePanel] Canvas size:', canvas.width, 'x', canvas.height);

          const ctx = canvas.getContext('2d');

          // 导出画布白底（纸张语义，恒亮，不接主题）
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          ctx.drawImage(
            img,
            padding * scaleFactor,
            padding * scaleFactor,
            svgWidth * scaleFactor,
            svgHeight * scaleFactor
          );

          const result = safeCanvasToDataUrl(canvas);
          resolve(result);
        } catch (e) {
          reject(e);
        }
      };

      img.onerror = function (err) {
        reject(new Error(t('markdown.svgLoadFailed', { message: String(err?.message || err) })));
      };

      img.src = dataUrl;
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * 从显示文本中剥离 [[artifact:路径|说明]] 声明标记（这些标记只用于产物解析，不展示给用户）
 * @param {string} text
 * @returns {string}
 */
export function stripArtifactMarkers(text) {
  if (!text) return '';
  // 先把围栏代码块掩成占位符，避免空白整理误伤代码块内的空行
  const fences = [];
  const masked = text.replace(/```[\s\S]*?```/g, (f) => { fences.push(f); return `\u0000F${fences.length - 1}\u0000`; });
  const stripped = masked
    .replace(/^[ \t]*\[\[artifact:[^\]]*\]\][ \t]*\n/gm, '')
    .replace(/[ \t]*\[\[artifact:[^\]]*\]\][ \t]*/g, '');
  // 未命中标记时原样返回，不做任何空白折叠
  const tidied = stripped === masked ? masked
    : stripped.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').replace(/\n+$/, '');
  return tidied.replace(/\u0000F(\d+)\u0000/g, (_, i) => fences[Number(i)]);
}

/**
 * 格式化 Markdown 文本
 */
export function formatMarkdown(text) {
  if (!text) return '';
  text = stripArtifactMarkers(text);
  
  // 提取 mermaid 图表并替换为占位符
  const mermaidBlocks = [];
  const mermaidIdSeed = Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  text = text.replace(/```mermaid\n?([\s\S]*?)```/g, (match, content) => {
    const index = mermaidBlocks.length;
    mermaidBlocks.push(content.trim());
    return `%%MERMAID_BLOCK_${index}%%`;
  });
  
  // 提取代码块并替换为占位符（保留语言标识）
  const codeBlocks = [];
  text = text.replace(/```(\w*)\n?([\s\S]*?)```/g, (match, language, content) => {
    const index = codeBlocks.length;
    codeBlocks.push({ language: language || 'text', content: content.trim() });
    return `%%CODE_BLOCK_${index}%%`;
  });
  
  // 提取表格并替换为占位符（外层竖线可选，与 GFM 一致）
  const tableExtract = extractTableBlocks(text);
  const tableBlocks = tableExtract.blocks;
  text = tableExtract.text;
  
  // 使用 marked 解析 Markdown
  let html = '';
  if (typeof marked !== 'undefined') {
    marked.setOptions({
      breaks: true,
      gfm: true
    });
    html = marked.parse(text);
  } else {
    // 降级处理：简单的格式化
    html = text
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/\n/g, '<br>');
  }
  
  html = DOMPurify.sanitize(html, {
    FORBID_TAGS: ['style', 'iframe', 'script', 'object', 'embed', 'svg'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'onchange', 'oninput', 'onkeydown', 'onkeyup', 'onkeypress'],
    ADD_ATTR: ['target']
  });
  
  // 还原 mermaid 图表占位符
  mermaidBlocks.forEach((content, index) => {
    const mermaidId = `mermaid-${mermaidIdSeed}-${index}`;
    // 重要：必须 HTML 转义内容，避免 mermaid 代码中的尖括号（如 <rows>、<br/> 等）
    // 被浏览器当作 HTML 标签解析，导致 content 内容变形或丢失
    // data-raw-code 保留 URL 编码的原始代码，供下载/导出使用
    // textContent 会被浏览器自动解码，mermaid 读取时仍是正确的原始内容
    html = html.replace(`%%MERMAID_BLOCK_${index}%%`, `<div class="mermaid" id="${mermaidId}" data-raw-code="${encodeURIComponent(content)}">${escapeHtml(content)}</div>`);
  });
  
  // 还原代码块占位符
  codeBlocks.forEach((block, index) => {
    const escapedContent = block.content
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
    
    html = html.replace(
      `%%CODE_BLOCK_${index}%%`,
      `<div class="code-block-container" style="position: relative;">
        <button class="code-copy-btn" data-code="${index}" title="${t('markdown.copyCode')}">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
            <path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25zM5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25z"/>
          </svg>
        </button>
        <pre><code class="language-${block.language}">${escapedContent}</code></pre>
      </div>`
    );
  });
  
  // 还原表格占位符（marked 通常会把独立占位符包成 <p>，替换时一并去掉，避免 <div> 嵌在 <p> 里）。
  // 用函数式替换：tableHTML 来自用户内容，直接当替换串会让单元格里的 `$&`/`$'` 等被当成替换模式。
  tableBlocks.forEach((table, index) => {
    const token = `%%TABLE_BLOCK_${index}%%`;
    const tableHTML = createTableHTML(table);
    const wrapped = new RegExp(`<p>\\s*${token}\\s*</p>`);
    html = wrapped.test(html)
      ? html.replace(wrapped, () => tableHTML)
      : html.replace(token, () => tableHTML);
  });
  
  return html;
}

/**
 * 解析单元格内的内联 Markdown（加粗、斜体、代码等）
 */
export function parseInlineMarkdown(text) {
  if (!text) return '';
  
  // 先转义 HTML（防止 XSS）
  let escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  
  // 解析行内代码 `` （必须在加粗之前处理，避免冲突）
  escaped = escaped.replace(/`([^`]+)`/g, '<code>$1</code>');
  
  // 解析加粗 **text**
  escaped = escaped.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  
  // 解析斜体 *text*
  escaped = escaped.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  
  // 解析删除线 ~~text~~
  escaped = escaped.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  
  return escaped;
}

/**
 * 按未转义的竖线拆分 Markdown 表格行（GFM 语义：单元格内 \| 表示字面竖线）
 * - \|  → 字面 |（不拆分单元格）
 * - \\| → 字面 \ + 单元格分隔符（偶数个反斜杠时竖线为分隔符）
 * 返回值包含行首/行尾竖线产生的空串，调用方可自行 slice(1, -1)
 */
export function splitTableCells(line) {
  const cells = [];
  let current = '';
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === '\\') {
      let n = 0;
      while (line[i + n] === '\\') n++;
      if (line[i + n] === '|') {
        // 奇数个反斜杠：竖线为字面量；偶数个：竖线为分隔符
        current += '\\'.repeat(Math.floor(n / 2));
        if (n % 2 === 1) {
          current += '|';
        } else {
          cells.push(current);
          current = '';
        }
        i += n + 1;
      } else {
        // 反斜杠后不是竖线：原样保留（如 \*、Windows 路径等）
        current += '\\'.repeat(n);
        i += n;
      }
      continue;
    }
    if (ch === '|') {
      cells.push(current);
      current = '';
      i++;
      continue;
    }
    current += ch;
    i++;
  }
  cells.push(current);
  return cells;
}

/**
 * 判断行尾是否为「未转义的竖线」（奇数个反斜杠表示竖线被转义，不算分隔符）
 */
function endsWithUnescapedPipe(text) {
  if (!text.endsWith('|')) return false;
  let backslashes = 0;
  let i = text.length - 2;
  while (i >= 0 && text[i] === '\\') {
    backslashes++;
    i--;
  }
  return backslashes % 2 === 0;
}

/**
 * 把一行 Markdown 表格拆成单元格数组（GFM：行首/行尾的外层竖线都是可选的）
 * 例：'| a | b |' / 'a | b' / '| a | b' 都得到 ['a', 'b']
 */
export function tableRowCells(line) {
  const trimmed = String(line == null ? '' : line).trim();
  if (!trimmed) return [];
  const cells = splitTableCells(trimmed);
  let start = 0;
  let end = cells.length;
  if (trimmed.startsWith('|')) start = 1;
  if (endsWithUnescapedPipe(trimmed)) end -= 1;
  if (end <= start) return [];
  return cells.slice(start, end);
}

/**
 * 是否为 GFM 表格分隔行（|---|---|、--- | :-: 等，外层竖线可选）
 */
function isTableSeparatorLine(line) {
  const trimmed = String(line == null ? '' : line).trim();
  if (!trimmed) return false;
  if (!trimmed.includes('|')) return /^:?-+:?$/.test(trimmed);
  const cells = tableRowCells(trimmed);
  if (cells.length === 0) return false;
  return cells.every(cell => /^:?-+:?$/.test(cell.trim()));
}

/** 行首为这些标记时属于新的块级结构，不能再算作表格行 */
function startsNewBlock(trimmed) {
  return /^(```|~~~)/.test(trimmed)
    || /^#{1,6}\s/.test(trimmed)
    || /^>/.test(trimmed)
    || /^([-*+]\s|\d+[.)]\s)/.test(trimmed);
}

/**
 * 提取 Markdown 表格（GFM：每个表格行的外层竖线都可省略），替换为占位符。
 * 之前只认「每行都以 | 开头和结尾」的写法，AI 常见的
 *   | 仓库 | 分支 |
 *   |---|---|
 *   `repo` | `branch`             ← 表体行没有外层竖线
 * 会被截走表头+分隔行、表体退化成普通段落（渲染成“一堆竖线”）。
 * @param {string} text
 * @param {string} marker 占位符前缀，默认 TABLE_BLOCK
 * @returns {{text: string, blocks: Array<{header: string, separator: string, body: string, full: string}>}}
 */
export function extractTableBlocks(text, marker = 'TABLE_BLOCK') {
  if (!text) return { text: text || '', blocks: [] };
  const lines = String(text).split('\n');
  const blocks = [];
  const output = [];
  let inFence = false;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      output.push(line);
      i++;
      continue;
    }

    // 表格必须顶格（缩进的表格留给 marked 处理，避免打乱列表层级），且表头与分隔行列数一致。
    // 仅排除行首空白；行尾空格是 AI 输出常见噪声，允许（存储时已 trim）。
    const isHeaderCandidate = !inFence && line.trimStart() === line && !startsNewBlock(trimmed)
      && trimmed.includes('|') && !isTableSeparatorLine(trimmed);

    if (isHeaderCandidate && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      const header = trimmed;
      const separator = lines[i + 1].trim();
      const columnCount = tableRowCells(header).length;
      if (columnCount > 0 && tableRowCells(separator).length === columnCount) {
        const bodyLines = [];
        let j = i + 2;
        while (j < lines.length) {
          const rowLine = lines[j];
          const rowTrimmed = rowLine.trim();
          if (!rowTrimmed || !rowTrimmed.includes('|') || startsNewBlock(rowTrimmed)) break;
          // 紧跟着另一张表的表头时结束当前表：当前行是表头、下一行是同列数的分隔行
          if (j + 1 < lines.length && isTableSeparatorLine(lines[j + 1])
            && tableRowCells(rowLine).length === tableRowCells(lines[j + 1]).length) break;
          bodyLines.push(rowLine);
          j++;
        }
        const index = blocks.length;
        blocks.push({ header, separator, body: bodyLines.join('\n'), full: [header, separator, ...bodyLines].join('\n') });
        // 占位符前后留空行，确保表格作为独立块级元素，避免被段落/标题包裹
        output.push('', `%%${marker}_${index}%%`, '');
        i = j;
        continue;
      }
    }

    output.push(line);
    i++;
  }

  return { text: output.join('\n'), blocks };
}

/**
 * 创建表格 HTML（含工具栏按钮）
 */
export function createTableHTML(tableData) {
  const { header, body, full } = tableData;
  const tableIndex = window.__tableBlocks ? window.__tableBlocks.length : 0;
  
  // 存储原始表格数据
  if (window.__tableBlocks) {
    window.__tableBlocks[tableIndex] = { full, header, body };
  }
  
  // 解析表头（按未转义竖线拆分，支持单元格内 \| 字面竖线与可选外层竖线）
  const headers = tableRowCells(header).map(cell => parseInlineMarkdown(cell.trim()));

  // 解析表格行数据
  const rows = body.trim().split('\n').filter(row => row.trim()).map(row => {
    return tableRowCells(row).map(cell => parseInlineMarkdown(cell.trim()));
  });
  
  // 构建表格 HTML
  let tableHTML = '<div class="table-container-wrapper"><table>';
  
  // 表头
  tableHTML += '<thead><tr>';
  headers.forEach((headerCell, index) => {
    const isLastColumn = index === headers.length - 1;
    if (isLastColumn) {
      // 最后一列，添加包裹容器和工具栏
      tableHTML += `<th class="table-header-cell-wrapper">
        ${headerCell}
        <div class="table-toolbar">
          <button class="table-toolbar-btn copy-md-btn" title="${t('markdown.copyMdTableTitle')}" data-table-full="${encodeURIComponent(full)}">
            <svg viewBox="0 0 16 16" fill="currentColor">
              <path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25zM5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25z"/>
            </svg>
          </button>
          <button class="table-toolbar-btn download-excel-btn" title="${t('markdown.downloadExcel')}" data-table-header="${encodeURIComponent(header)}" data-table-body="${encodeURIComponent(body)}">
            <svg viewBox="0 0 16 16" fill="currentColor">
              <path d="M.5 9.9a.5.5 0 0 1 .5.5v2.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-2.5a.5.5 0 0 1 1 0v2.5a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2v-2.5a.5.5 0 0 1 .5-.5z"/>
              <path d="M7.646 11.854a.5.5 0 0 0 .708 0l3-3a.5.5 0 0 0-.708-.708L8.5 10.293V1.5a.5.5 0 0 0-1 0v8.793L5.354 8.146a.5.5 0 1 0-.708.708l3 3z"/>
            </svg>
          </button>
          <button class="table-toolbar-btn export-table-img-btn" title="${t('markdown.exportTableImage')}">
            <svg viewBox="0 0 16 16" fill="currentColor">
              <path d="M6.002 5.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z"/>
              <path d="M2.002 1a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V3a2 2 0 0 0-2-2h-12zm12 1a1 1 0 0 1 1 1v6.5l-3.777-1.947a.5.5 0 0 0-.577.093l-3.71 3.71-2.66-1.772a.5.5 0 0 0-.63.062L1.002 12V3a1 1 0 0 1 1-1h12z"/>
            </svg>
          </button>
        </div>
      </th>`;
    } else {
      tableHTML += `<th>${headerCell}</th>`;
    }
  });
  tableHTML += '</tr></thead>';
  
  // 表格主体
  tableHTML += '<tbody>';
  rows.forEach(row => {
    tableHTML += '<tr>';
    row.forEach(cell => {
      tableHTML += `<td>${cell}</td>`;
    });
    tableHTML += '</tr>';
  });
  tableHTML += '</tbody>';
  
  tableHTML += '</table></div>';
  
  return tableHTML;
}

/**
 * 下载表格为 Excel（CSV 格式）
 */
export function downloadTableAsExcel(tableBlock) {
  try {
    const { header, body } = tableBlock;
    
    // 解析表头（按未转义竖线拆分，支持单元格内 \| 字面竖线与可选外层竖线）
    const headers = tableRowCells(header).map(cell => cell.trim());
    
    // 解析表格行数据
    const rows = body.trim().split('\n').filter(row => row.trim()).map(row => {
      return tableRowCells(row).map(cell => cell.trim());
    });
    
    // 转换为 CSV 格式
    let csvContent = '\uFEFF'; // BOM for UTF-8
    
    // 添加表头
    csvContent += headers.map(cell => `"${cell.replace(/"/g, '""')}"`).join(',') + '\n';
    
    // 添加数据行
    rows.forEach(row => {
      csvContent += row.map(cell => `"${cell.replace(/"/g, '""')}"`).join(',') + '\n';
    });
    
    // 创建 Blob 并下载
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `table-${Date.now()}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    
    logger.debug('[SidePanel] Excel download successful');
  } catch (error) {
    logger.error('[SidePanel] download Excel failed:', error);
    showToast(t('markdown.downloadFailed', { message: error.message }), 'error');
  }
}

/**
 * 渲染所有 mermaid 图表
 */
/**
 * Extract meaningful error message from mermaid error object
 */
function getMermaidErrorDetail(err) {
  if (!err) return t('markdown.unknownError');
  if (typeof err === 'string') return err;
  // mermaid 可能抛出非标准 Error 对象
  const msg = err.message || err.str || err.msg || err.text || '';
  if (msg) return msg;
  // 尝试 JSON 序列化
  try { return JSON.stringify(err); } catch (e) { return String(err); }
}

const MERMAID_RENDER_MAX_RETRIES = 2;

/** 语法类错误可尝试改写源码修复；「No diagram type detected」属版本能力缺失，改写无效 */
const MERMAID_SYNTAX_ERROR_RE = /(Parse error|syntax error|Lexical error)/i;

/** 取图类型：跳过 %%{init}%% 指令与 %% 注释后的第一条语句，如 flowchart / xychart-beta */
function getMermaidDiagramType(source) {
  const firstLine = source.split('\n').map((line) => line.trim()).find((line) => line && !line.startsWith('%%'));
  return firstLine ? firstLine.split(/[\s{]/)[0].toLowerCase() : '';
}

/**
 * 修复 AI 生成源码里「已确认会导致解析失败、且改写后能正常解析」的写法。
 * 只做确定性替换；无可修复项时原样返回，由调用方按失败处理。
 */
export function repairMermaidSource(source) {
  if (typeof source !== 'string' || !source) return source;

  const diagramType = getMermaidDiagramType(source);
  let fixed = source;

  // 流程图标签里的 \" 不是合法转义，双引号要用实体 #quot;
  fixed = fixed.replace(/\\"/g, '#quot;');

  // click 的 URL 不能用反引号包裹，否则会被词法成 MD_STR
  fixed = fixed.replace(/^(\s*click\s+\S+\s+)"`([^`]*)`"/gm, '$1"$2"');

  // xychart 的 x 轴分类标签必须加引号，裸中文会词法失败
  if (diagramType === 'xychart-beta' || diagramType === 'xychart') {
    fixed = fixed.replace(/^(\s*x-axis\s+)\[(.*)\]\s*$/gm, (match, prefix, inner) => {
      const labels = inner.split(',').map((label) => label.trim()).filter(Boolean);
      if (labels.length === 0) return match;
      const quoted = labels.map((label) => (/^".*"$/.test(label) ? label : `"${label.replace(/"/g, '')}"`));
      return `${prefix}[${quoted.join(', ')}]`;
    });
  }

  // requirement 的 id/text 值不支持裸中文和连字符，统一加引号
  if (diagramType === 'requirementdiagram') {
    fixed = fixed.replace(/^(\s*(?:id|text)\s*:\s*)(.+)$/gm, (match, prefix, value) => {
      const trimmed = value.trim();
      return /^".*"$/.test(trimmed) ? match : `${prefix}"${trimmed.replace(/"/g, '#quot;')}"`;
    });
  }

  // mindmap 里节点名恰好是 Mindmap 时会被词法成关键字（首行图类型无缩进，不受影响）
  if (diagramType === 'mindmap') {
    fixed = fixed.replace(/^(\s+)mindmap\s*$/gim, '$1"Mindmap"');
  }

  return fixed;
}

/**
 * 取容器里「真正的图表 SVG」。
 * 不能直接用 container.querySelector('svg')：工具栏的复制按钮里也有一个 svg 图标，
 * 从缓存/持久化 HTML 恢复出「有工具栏但图表 svg 缺失」的容器时，会把它误判为已渲染，
 * 进而跳过重渲染、并在 addMermaidControls 里报「SVG not found」。
 */
function getChartSvg(container) {
  const direct = Array.from(container.children || [])
    .find((el) => el.tagName && el.tagName.toLowerCase() === 'svg');
  if (direct) return direct;
  return container.querySelector('.mermaid-svg-wrapper > svg');
}

/**
 * 渲染单个 mermaid 容器（带重试）
 * 注意：mermaid.run() 失败时会修改 DOM 内容（替换为错误展示），
 * 因此需要在渲染前保存原始内容，重试时恢复。
 * 语法错误会先用 repairMermaidSource 改写一次再重试；data-raw-code 始终保持原始源码。
 */
export async function renderSingleMermaid(container, retries = MERMAID_RENDER_MAX_RETRIES) {
  // 已有图表 SVG（例如从虚拟 DOM 缓存恢复），跳过重渲染，直接复用
  if (getChartSvg(container)) {
    return { success: true };
  }

  // 保存原始内容：优先使用 data-raw-code 属性（不受 DOM 修改影响）
  const rawCode = container.getAttribute('data-raw-code');
  const originalContent = rawCode ? decodeURIComponent(rawCode) : (container.textContent || '');
  let source = originalContent;
  let repairTried = false;

  for (let attempt = 0; attempt <= retries; attempt++) {
    // 重试前恢复内容（mermaid.run 失败会修改 DOM）；不清理 data-processed 会被跳过
    if (attempt > 0) {
      container.textContent = source;
      container.removeAttribute('data-processed');
    }

    try {
      // 部分图会算出负的 rect 尺寸，钳掉以免浏览器在扩展错误页刷屏
      await withSvgSizeGuard(() => mermaid.run({ nodes: [container] }));
      return { success: true };
    } catch (err) {
      const detail = getMermaidErrorDetail(err);
      // AI 生成的语法常有可确定性修复的写法问题，先改写一次再重试
      if (!repairTried && MERMAID_SYNTAX_ERROR_RE.test(detail)) {
        repairTried = true;
        const repairedSource = repairMermaidSource(originalContent);
        if (repairedSource && repairedSource !== originalContent) {
          source = repairedSource;
          container.textContent = source;
          container.removeAttribute('data-processed');
          try {
            await withSvgSizeGuard(() => mermaid.run({ nodes: [container] }));
            logger.debug('[SidePanel] Mermaid rendered after source repair');
            return { success: true };
          } catch (repairErr) {
            logger.debug('[SidePanel] Mermaid still failed after source repair:', getMermaidErrorDetail(repairErr));
          }
        }
      }
      // 某些错误重试无意义（如语法错误），直接返回失败
      const noRetry = /(Parse error|syntax error|Lexical error|No diagram type detected)/i;
      if (noRetry.test(detail) || attempt >= retries) {
        // 图表语法错误属于用户内容问题：只打 debug（DevTools 可见），不进扩展「错误」页
        logger.debug('[SidePanel] Mermaid render failed,original content ( before 300chars):', originalContent.substring(0, 300));
        // 恢复原始内容，方便调用方显示友好的错误提示
        container.textContent = originalContent;
        return { success: false, detail, err };
      }
      // 重试前短暂等待
      await new Promise(r => setTimeout(r, 200));
    }
  }
}

export async function renderMermaidCharts() {
  const allContainers = Array.from(document.querySelectorAll('.mermaid'));
  if (allContainers.length === 0) {
    return;
  }

  // 已渲染（有 svg）的容器无需重跑 mermaid；但从会话 DOM 缓存/持久化 HTML 恢复时，
  // 工具栏只是死 DOM（事件监听不会随 innerHTML 回来），必须重建，
  // 否则历史会话右上角的缩放/复制工具条会整条消失。
  const rendered = allContainers.filter((el) => !!getChartSvg(el));
  const mermaidElements = allContainers.filter((el) => !getChartSvg(el));
  for (const container of rendered) {
    addMermaidControls(container);
  }
  if (mermaidElements.length === 0) {
    return;
  }

  // 按需加载 mermaid 库（首次调用时加载 3.2MB 脚本，后续复用缓存）
  try {
    await loadMermaid();
  } catch (e) {
    logger.warn('[SidePanel] Mermaid lib failed to load:', e);
    return;
  }
  
  logger.debug('[SidePanel] ===== renderMermaidCharts start =====');
  logger.debug('[SidePanel] find to  mermaid element count:', mermaidElements.length);
  
  // 逐个渲染 mermaid 元素，避免单个失败影响其他图表
  for (let i = 0; i < mermaidElements.length; i++) {
    const container = mermaidElements[i];
    const result = await renderSingleMermaid(container);
    
    if (result.success) {
      logger.debug('[SidePanel] ', i + 1, ' mermaid chart render successful');
      addMermaidControls(container);
    } else {
      // 语法错误等渲染失败只在控制台留痕，不在会话里插报错块打扰阅读
      logger.debug('[SidePanel] ', i + 1, ' mermaid chart render failed:', result.detail, result.err);
    }
  }
  
  logger.debug('[SidePanel] ===== renderMermaidCharts complete =====');
}

/**
 * 主题切换时重渲染已渲染的 mermaid 图表（读取 data-raw-code 原始代码，
 * 清空 SVG/data-processed 后按新主题重跑）。mermaid 未加载时直接返回，
 * 因为后续首次渲染会按当前生效主题初始化，无需在此处理。
 */
export async function rerenderMermaidForTheme() {
  if (typeof window === 'undefined' || typeof window.mermaid === 'undefined') return;
  const containers = document.querySelectorAll('.mermaid');
  if (containers.length === 0) return;
  const mermaid = window.mermaid;
  mermaid.initialize(mermaidThemeConfig());
  for (const container of containers) {
    const svg = getChartSvg(container);
    if (!svg) continue; // 未渲染/错误态跳过，下次渲染自然用新主题
    const raw = container.getAttribute('data-raw-code');
    if (!raw) continue;
    svg.remove();
    const controls = container.querySelector('.mermaid-controls');
    if (controls) controls.remove();
    container.removeAttribute('data-processed');
    container.innerHTML = '';
    container.textContent = decodeURIComponent(raw);
    const result = await renderSingleMermaid(container);
    if (result.success) {
      addMermaidControls(container);
    }
  }
}

/**
 * 格式化消息内容（Markdown 渲染）
 */
export function formatMessageContent(text) {
  if (!text) return '';
  return `<div class="markdown-body">${formatMarkdown(text)}</div>`;
}

/**
 * 为 mermaid 容器添加缩放/拖拽/复制控件
 */
export function addMermaidControls(container) {
  // 先确认图表 SVG 真的存在，再移除旧工具栏：
  // 否则「只有工具栏、图表没渲染出来」的容器会被误删工具栏并打出无意义告警。
  const svgElement = getChartSvg(container);
  if (!svgElement) {
    logger.debug('[SidePanel] skip mermaid controls,no rendered svg:', container.innerHTML.substring(0, 100));
    return;
  }
  
  // 移除旧的工具栏（例如从虚拟 DOM 缓存恢复的，事件监听器已失效）
  const existingControls = container.querySelector('.mermaid-controls');
  if (existingControls) {
    existingControls.remove();
  }
  
  logger.debug('[SidePanel] find to  SVG element,start addingtoolbar');
  logger.debug('[SidePanel] container class name:', container.className);
  logger.debug('[SidePanel] container HTML:', container.innerHTML.substring(0, 200));
  
  // 设置 container 为 relative 定位
  container.style.position = 'relative';
  container.style.cursor = 'grab';
  container.style.userSelect = 'none';
  container.style.webkitUserSelect = 'none';
  
  // 创建 SVG 包装器
  let svgWrapper = container.querySelector('.mermaid-svg-wrapper');
  if (!svgWrapper) {
    svgWrapper = document.createElement('div');
    svgWrapper.className = 'mermaid-svg-wrapper';
    svgWrapper.style.transformOrigin = 'center center';
    svgWrapper.style.transition = 'transform 0.2s ease';
    svgWrapper.style.display = 'inline-block';
    svgWrapper.style.width = '100%';
    container.insertBefore(svgWrapper, container.firstChild);
  }
  // 缓存恢复可能留下空包装器：新渲染出的 SVG 不在里面时必须重新挂载，
  // 否则缩放 transform 作用在空包装器上，工具栏按钮看起来失效。
  if (!svgWrapper.contains(svgElement)) {
    svgElement.style.maxWidth = '100%';
    svgElement.style.height = 'auto';
    svgElement.style.userSelect = 'none';
    svgElement.style.webkitUserSelect = 'none';
    svgWrapper.appendChild(svgElement);

    // 隐藏原始的 mermaid 代码文本（只显示渲染后的 SVG）
    // 只移除文本节点，保留所有元素节点（如工具栏等）
    const nodesToRemove = [];
    Array.from(container.childNodes).forEach(node => {
      if (node.nodeType === Node.TEXT_NODE && node.textContent.trim()) {
        nodesToRemove.push(node);
      }
    });
    nodesToRemove.forEach(node => node.remove());
  }
  
  // 创建控制按钮（使用 Unicode 字符）
  const controls = document.createElement('div');
  controls.className = 'mermaid-controls';
  controls.innerHTML = `
    <button class="zoom-in" title="${t('markdown.zoomIn')}">+</button>
    <button class="zoom-out" title="${t('markdown.zoomOut')}">−</button>
    <button class="reset-zoom" title="${t('markdown.reset')}">↺</button>
    <button class="copy-to-clipboard" title="${t('markdown.copyToClipboard')}">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
        <path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25zM5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25z"/>
      </svg>
    </button>
    <button class="download-png" title="${t('markdown.downloadImage')}">↓</button>
    <button class="view-source" title="${t('markdown.viewSource')}">&lt;/&gt;</button>
  `;
  
  container.appendChild(controls);
  logger.debug('[SidePanel] toolbar HTML added');
  logger.debug('[SidePanel] container subelement:', Array.from(container.children).map(c => c.className).join(', '));

  if (!container._pngDataUrl) {
    svgToPngDataUrl(svgElement).then(dataUrl => {
      container._pngDataUrl = dataUrl;
      container._pngBlob = null;
    }).catch(err => {
      logger.warn('[SidePanel] Mermaid PNG pre-convert failed:', err.message);
    });
  }

  // 缩放状态 - 支持无限缩放
  let scale = 1;
  const MIN_SCALE = 0.01;
  const MAX_SCALE = 100;
  const SCALE_STEP = 0.15;
  
  // 保存原始的 mermaid 源代码（优先使用 data-raw-code 属性中保存的原始代码）
  let rawSourceCode = container.dataset.rawCode || '';
  
  if (!rawSourceCode) {
    // 尝试从 SVG 的 title 元素获取源代码
    const titleEl = svgElement.querySelector('title');
    if (titleEl && titleEl.textContent) {
      rawSourceCode = titleEl.textContent.trim();
    }
  }
  
  // 如果 title 中没有，尝试从 SVG 的 comment 中获取
  if (!rawSourceCode) {
    const commentEl = svgElement.querySelector('script[type="text/plain"]');
    if (commentEl) {
      rawSourceCode = commentEl.textContent.trim();
    }
  }
  
  // 记录原始源代码到 container 的 data 属性上
  if (rawSourceCode && !container.dataset.rawMermaidCode) {
    container.dataset.rawMermaidCode = rawSourceCode;
  }
  
  // 查看源代码按钮事件 - 使用保存的原始源代码
  const viewSourceBtn = controls.querySelector('.view-source');
  viewSourceBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    // 从 data-raw-code 属性获取原始源代码（URL 编码）
    const rawCodeAttr = container.getAttribute('data-raw-code');
    const sourceCode = rawCodeAttr ? decodeURIComponent(rawCodeAttr) : container.dataset.rawMermaidCode || '';
    toggleMermaidSourceView(container, sourceCode, svgWrapper, svgElement, scale, { MIN_SCALE, MAX_SCALE, SCALE_STEP });
  });
  
  // 复制到剪贴板按钮事件
  controls.querySelector('.copy-to-clipboard').addEventListener('click', (e) => {
    e.stopPropagation();
    copyMermaidToClipboard(svgElement, svgWrapper, scale);
  });
  
  // 下载 PNG
  controls.querySelector('.download-png').addEventListener('click', (e) => {
    e.stopPropagation();
    downloadMermaidPNG(svgElement, scale);
  });
  
  // 鼠标滚轮缩放（需要同时按下 Ctrl 或 Cmd 键）
  container.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return; // 只有按下 Ctrl 或 Cmd 键时才缩放
    
    e.preventDefault();
    e.stopPropagation();
    
    if (e.deltaY < 0) {
      scale = Math.min(MAX_SCALE, scale + SCALE_STEP);
    } else {
      scale = Math.max(MIN_SCALE, scale - SCALE_STEP);
    }
    applyTransform();
  }, { passive: false });
  
  // 拖拽状态
  let isDragging = false;
  let startX, startY, translateX = 0, translateY = 0;
  
  // 应用变换
  function applyTransform() {
    svgWrapper.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scale})`;
  }
  
  // 放大
  controls.querySelector('.zoom-in').addEventListener('click', (e) => {
    e.stopPropagation();
    scale = Math.min(MAX_SCALE, scale + SCALE_STEP);
    applyTransform();
  });
  
  // 缩小
  controls.querySelector('.zoom-out').addEventListener('click', (e) => {
    e.stopPropagation();
    scale = Math.max(MIN_SCALE, scale - SCALE_STEP);
    applyTransform();
  });
  
  // 重置
  controls.querySelector('.reset-zoom').addEventListener('click', (e) => {
    e.stopPropagation();
    scale = 1;
    translateX = 0;
    translateY = 0;
    applyTransform();
  });
  
  // 拖拽功能
  container.addEventListener('mousedown', (e) => {
    if (e.target.tagName === 'BUTTON') return;
    isDragging = true;
    startX = e.clientX - translateX;
    startY = e.clientY - translateY;
    container.style.cursor = 'grabbing';
  });
  
  document.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    translateX = e.clientX - startX;
    translateY = e.clientY - startY;
    applyTransform();
  });
  
  document.addEventListener('mouseup', () => {
    if (isDragging) {
      isDragging = false;
      container.style.cursor = 'grab';
    }
  });
}

/**
 * 从 data URL 提取 MIME 类型
 */
function getDataUrlMimeType(dataUrl) {
  const match = dataUrl.match(/^data:([^;]+)/);
  return match ? match[1] : 'image/png';
}

/**
 * 从 data URL 获取文件扩展名
 */
function getDataUrlExtension(dataUrl) {
  const mime = getDataUrlMimeType(dataUrl);
  const ext = mime.split('/')[1];
  return ext === 'jpeg' ? 'jpg' : (ext || 'png');
}

/**
 * 将 data URL 转为 Blob（自动检测格式）
 */
function dataUrlToBlob(dataUrl) {
  const mime = getDataUrlMimeType(dataUrl);
  const base64 = dataUrl.split(',')[1] || '';
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/**
 * 下载 data URL 为文件（自动检测格式）
 */
function downloadDataUrl(dataUrl, filename) {
  // 根据 data URL 的实际格式修正文件扩展名
  const ext = getDataUrlExtension(dataUrl);
  const baseName = filename.replace(/\.(png|jpg|jpeg)$/i, '');
  const finalName = baseName + '.' + ext;

  const downloadLink = document.createElement('a');
  downloadLink.href = dataUrl;
  downloadLink.download = finalName;
  document.body.appendChild(downloadLink);
  downloadLink.click();
  document.body.removeChild(downloadLink);
}

/**
 * 将 Mermaid 图表复制到剪贴板（作为图片）
 * 如果剪贴板写入失败，自动降级为下载
 */
export async function copyMermaidToClipboard(svgElement, svgWrapper, scale) {
  try {
    const container = svgElement.closest('.mermaid');
    const cachedPng = container && container._pngDataUrl;

    // 优先使用缓存的 PNG
    let dataUrl = cachedPng;
    if (!dataUrl) {
      dataUrl = await svgToPngDataUrl(svgElement);
    }

    const blob = dataUrlToBlob(dataUrl);
    const blobMime = getDataUrlMimeType(dataUrl);
    const downloadFilename = 'mermaid-diagram-' + Date.now() + '.png';

    // 尝试使用 Clipboard API 写入
    if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
      try {
        await navigator.clipboard.write([
          new ClipboardItem({ [blobMime]: blob })
        ]);
        showToast(t('markdown.mermaidCopied'), 'success');
        return;
      } catch (clipboardErr) {
        logger.warn('[SidePanel] Clipboard API write failed,downgrade to download:', clipboardErr.message);
      }
    }

    // 降级方案：自动下载
    showToast(t('markdown.autoDownloadChart'), 'warning');
    downloadDataUrl(dataUrl, downloadFilename);
  } catch (error) {
    logger.error('[SidePanel] copyto clipboard failed:', error);
    showToast(t('markdown.copyFailed', { message: error.message }), 'error');
  }
}

/**
 * 下载 Mermaid 图表为 PNG
 */
export async function downloadMermaidPNG(svgElement, scale) {
  try {
    const container = svgElement.closest('.mermaid');
    const cachedPng = container && container._pngDataUrl;
    const filename = 'mermaid-diagram-' + Date.now() + '.png';

    if (cachedPng) {
      downloadDataUrl(cachedPng, filename);
      return;
    }

    const dataUrl = await svgToPngDataUrl(svgElement);
    downloadDataUrl(dataUrl, filename);
  } catch (error) {
    logger.error('[SidePanel] download PNG failed:', error);
    showToast(t('markdown.downloadFailed', { message: error.message }), 'error');
  }
}

/**
 * 切换 Mermaid 图表源代码查看模式
 */
export function toggleMermaidSourceView(container, sourceCode, svgWrapper, svgElement, currentScale, scaleConfig) {
  const sourceView = container.querySelector('.mermaid-source-view');
  const controls = container.querySelector('.mermaid-controls');
  
  if (sourceView) {
    // 当前是源代码视图，切换回图表视图
    if (sourceView.parentElement) {
      sourceView.parentElement.remove();
    }
    
    // 重新显示 SVG 包装器
    if (svgWrapper) {
      svgWrapper.style.display = 'inline-block';
    }
    
    // 恢复图表模式的不可选中状态
    container.style.userSelect = 'none';
    container.style.webkitUserSelect = 'none';
    container.style.cursor = 'grab';
    
    // 重新添加工具栏
    addMermaidControls(container);
  } else {
    // 当前是图表视图，切换到源代码视图
    
    // 隐藏 SVG 包装器
    if (svgWrapper) {
      svgWrapper.style.display = 'none';
    }
    
    // 移除旧的工具栏
    if (controls) {
      controls.remove();
    }
    
    // 源码模式允许文本选中
    container.style.userSelect = 'text';
    container.style.webkitUserSelect = 'text';
    container.style.cursor = 'auto';
    
    // 创建源代码视图容器
    const sourceWrapper = document.createElement('div');
    sourceWrapper.className = 'mermaid-container-wrapper';
    sourceWrapper.style.position = 'relative';
    
    // 创建源代码显示区域
    const sourcePre = document.createElement('pre');
    sourcePre.className = 'mermaid-source-view';
    sourcePre.style.position = 'relative';
    sourcePre.textContent = sourceCode;
    
    // 创建复制按钮
    const copyBtn = document.createElement('button');
    copyBtn.className = 'source-copy-btn';
    copyBtn.title = t('markdown.copySourceTitle');
    copyBtn.innerHTML = `
      <svg viewBox="0 0 16 16" fill="currentColor">
        <path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25zM5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25z"/>
      </svg>
    `;
    
    // 复制按钮事件
    copyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      copyToClipboard(sourceCode, copyBtn);
    });
    
    // 创建切换回图表视图的按钮
    const backToChartBtn = document.createElement('button');
    backToChartBtn.className = 'source-copy-btn';
    backToChartBtn.style.right = '44px';
    backToChartBtn.title = t('markdown.backToChart');
    backToChartBtn.innerHTML = `
      <svg viewBox="0 0 16 16" fill="currentColor">
        <path d="M11.534 7h3.932a.25.25 0 0 1 .192.41l-1.966 2.36a1.25 1.25 0 0 0 0 1.32l1.965 2.36a.25.25 0 0 1-.192.41h-3.932a.25.25 0 0 1-.192-.41l-1.966-2.36a1.25 1.25 0 0 0 0-1.32l1.966-2.36a.25.25 0 0 1 .192-.41zm-6.068 0H1.534a.25.25 0 0 0-.192.41l1.966 2.36a1.25 1.25 0 0 1 0 1.32l-1.966 2.36A.25.25 0 0 0 1.534 14h3.932a.25.25 0 0 0 .192-.41l-1.966-2.36a1.25 1.25 0 0 1 0-1.32l1.966-2.36a.25.25 0 0 0-.192-.41z"/>
      </svg>
    `;
    
    // 切换回图表视图按钮事件
    backToChartBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMermaidSourceView(container, sourceCode, svgWrapper, svgElement, currentScale, scaleConfig);
    });
    
    // 组装 DOM
    sourcePre.appendChild(copyBtn);
    sourcePre.appendChild(backToChartBtn);
    sourceWrapper.appendChild(sourcePre);
    container.appendChild(sourceWrapper);
  }
}

/**
 * 在消息添加后渲染 mermaid
 */
export async function renderMessageMermaid(messageDiv) {
  logger.debug('[SidePanel] ===== renderMessageMermaid start =====');
  
  // 先检查是否有 mermaid 元素，没有则跳过加载 3.2MB 库
  const mermaidElements = messageDiv.querySelectorAll('.mermaid');
  if (mermaidElements.length === 0) {
    logger.debug('[SidePanel] not found mermaid element');
    return;
  }

  // 按需加载 mermaid 库
  try {
    await loadMermaid();
  } catch (e) {
    logger.warn('[SidePanel] Mermaid lib failed to load:', e);
    return;
  }
  
  // 等待 DOM 完全更新
  await new Promise(resolve => setTimeout(resolve, 300));
  
  logger.debug('[SidePanel] find to  mermaid element count:', mermaidElements.length);
  
  try {
    // 逐个渲染，避免批量模式下 DOM 引用失效导致工具栏添加失败
    for (let i = 0; i < mermaidElements.length; i++) {
      const container = mermaidElements[i];
      const result = await renderSingleMermaid(container);
      
      // 渲染后重新查询，确保拿到最新的 DOM 引用
      const currentContainer = messageDiv.querySelectorAll('.mermaid')[i];
      
      if (result.success && currentContainer) {
        logger.debug('[SidePanel] ', i + 1, ' mermaid chart render successful');
        addMermaidControls(currentContainer);
      } else if (currentContainer) {
        // 失败只在控制台留痕，不在会话里插报错块
        logger.debug('[SidePanel] ', i + 1, ' mermaid chart render failed:', result.detail, result.err);
      }
    }
    
    logger.debug('[SidePanel] Mermaid rendercomplete');
    
    // 验证工具栏是否添加成功
    const controls = messageDiv.querySelectorAll('.mermaid-controls');
    logger.debug('[SidePanel] toolbar addresult:', controls.length, 'successful');
  } catch (error) {
    logger.debug('[SidePanel] Mermaid overall render failed:', error);
  }
  
  // 添加代码块复制按钮事件
  addCodeCopyButtons();
}

// Ctrl+单击复制代码的事件委托是否已绑定
let ctrlClickBound = false;

/**
 * 设置 Ctrl+单击复制代码事件（委托在 document 上，只绑定一次）
 * 作用域限聊天区与全屏查看覆盖层：节点迁移会把消息移出 #chatContainer，
 * 若仍绑在 #chatContainer 上则全屏里 Ctrl+单击失效（与按钮委托 R1 同源）。
 */
function setupCodeCtrlClick() {
  if (ctrlClickBound) return;
  ctrlClickBound = true;

  document.addEventListener('click', (e) => {
    // 必须按下 Ctrl（Windows/Linux）或 Cmd（Mac），且必须是左键点击（排除右键/Ctrl+Click）
    if ((!e.ctrlKey && !e.metaKey) || e.button !== 0) return;

    // 作用域：仅聊天消息区、全屏查看覆盖层、知识库文档预览与划词浮层（节点迁移后消息不在 #chatContainer 内）。
    // 工作目录预览有各自的 Ctrl+单击处理，不在此列，避免重复复制/双 toast。
    if (!e.target.closest?.('#chatContainer, .message-fullscreen-body, .kb-doc-markdown, .selection-answer-popup')) return;

    // 点击目标是 <code> 元素，或代码块容器内的任意位置
    let codeEl = e.target.closest('code');
    if (!codeEl) {
      // 点击可能落在 <pre> 内边距或空白区域（<code> 是 <pre> 的子元素而非祖先）
      const preEl = e.target.closest('pre');
      if (preEl) {
        codeEl = preEl.querySelector('code');
      }
      if (!codeEl) {
        const container = e.target.closest('.code-block-container');
        if (container) {
          codeEl = container.querySelector('code');
        }
      }
    }
    if (!codeEl) return;

    // 排除复制按钮区域内的点击（按钮自己的点击事件会 stopPropagation）
    const copyBtn = e.target.closest('.code-copy-btn');
    if (copyBtn) return;

    e.preventDefault();
    const codeText = codeEl.textContent;
    if (!codeText) return;

    navigator.clipboard.writeText(codeText).then(() => {
      // 判断是行内代码还是代码块
      const isCodeBlock = codeEl.closest('.code-block-container');
      const label = isCodeBlock ? t('markdown.codeBlockLabel') : t('markdown.codeLabel');
      showToast(t('markdown.copiedToClipboard', { label }), 'success');
    }).catch((err) => {
      logger.error('[SidePanel] Ctrl+clickcopy failed:', err);
      // 降级方案
      const textArea = document.createElement('textarea');
      textArea.value = codeText;
      textArea.style.position = 'fixed';
      textArea.style.left = '-999999px';
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
      showToast(t('markdown.codeCopied'), 'success');
    });
  });

  logger.debug('[SidePanel] Ctrl+clickcopycodeeventbound (document delegate)');
}

/**
 * 添加代码块复制按钮事件
 */
export function addCodeCopyButtons() {
  // PERF-10：由“每次渲染 document 全表扫描 + 逐钮 addEventListener + dataset.bound 防重复”
  // 改为 document 捕获阶段一次性事件委托（见 ensureToolbarDelegate）。这里只负责“确保委托已绑”。
  ensureToolbarDelegate();
  // Ctrl+单击复制（document 委托，作用域限聊天区与全屏覆盖层，只绑一次）
  setupCodeCtrlClick();
}

/**
 * 从 DOM 中提取表格数据（历史消息的最终 fallback）
 */
function extractTableFromDOM(btn) {
  const table = btn.closest('.table-container-wrapper')?.querySelector('table');
  if (!table) return null;

  // 提取表头
  const headers = [];
  table.querySelectorAll('thead th').forEach(th => {
    // 取第一个文本子节点（排除 toolbar 中的 SVG 文本）
    let text = '';
    for (const node of th.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        text += node.textContent;
      } else if (node.nodeType === Node.ELEMENT_NODE && !node.classList.contains('table-toolbar') && !node.closest('.table-toolbar')) {
        text += node.textContent || '';
      }
    }
    headers.push(text.trim());
  });

  // 提取表体
  const bodyRows = [];
  table.querySelectorAll('tbody tr').forEach(tr => {
    const cells = [];
    tr.querySelectorAll('td').forEach(td => {
      cells.push(td.textContent.trim());
    });
    bodyRows.push(cells);
  });

  if (headers.length === 0 && bodyRows.length === 0) return null;

  // 构建 Markdown 表格（单元格内竖线转义为 \|，保证复制出的 Markdown 仍是合法表格）
  const escapeCell = (text) => text.replace(/\|/g, '\\|');
  const headerLine = '| ' + headers.map(escapeCell).join(' | ') + ' |';
  const sepLine = '| ' + headers.map(() => '---').join(' | ') + ' |';
  const bodyLines = bodyRows.map(row => '| ' + row.map(escapeCell).join(' | ') + ' |').join('\n');

  return {
    full: headerLine + '\n' + sepLine + '\n' + bodyLines,
    header: headerLine + '\n' + sepLine,
    body: bodyLines
  };
}

/**
 * 添加表格工具栏按钮事件
 */
// PERF-10：代码复制 / 表格工具栏按钮改为 document 捕获阶段一次性事件委托。
// 以下四个处理器逐字沿用旧逐钮 handler 的逻辑，仅把闭包里的 btn 改为入参、
// 把开头的 e.stopPropagation() 上移到委托里（统一由委托阻断冒泡）。
function handleCodeCopy(btn) {
  // 从父容器获取代码，而不是全局查询
  const container = btn.closest('.code-block-container');
  if (container) {
    const codeElement = container.querySelector('pre code');
    if (codeElement) {
      copyToClipboard(codeElement.textContent, btn);
    }
  }
}

function handleCopyMd(btn, e) {
  // Ctrl/Command + 点击：复制富文本表格
  if (e.ctrlKey || e.metaKey) {
    const tableEl = btn.closest('.table-container-wrapper')?.querySelector('table');
    if (tableEl) {
      try {
        const cleanTable = cleanTableForClipboard(tableEl);
        const richHTML = cleanTable.outerHTML;

        // 确保文档有焦点
        btn.focus();

        const blob = new Blob([richHTML], { type: 'text/html' });
        const item = new ClipboardItem({ 'text/html': blob });
        navigator.clipboard.write([item]).then(() => {
          showToast(t('markdown.copiedRichTable'));
        }).catch(() => {
          // Fallback: 通过临时 DOM 选中 + execCommand
          const tempDiv = document.createElement('div');
          tempDiv.style.cssText = 'position:fixed;left:-999999px;top:-999999px;';
          tempDiv.innerHTML = richHTML;
          document.body.appendChild(tempDiv);

          const range = document.createRange();
          range.selectNodeContents(tempDiv);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);

          try {
            btn.focus();
            document.execCommand('copy');
            showToast(t('markdown.copiedRichTable'));
          } catch (e2) {
            showToast(t('markdown.copyRichTableFailed'), 'error');
          } finally {
            sel.removeAllRanges();
            document.body.removeChild(tempDiv);
          }
        });
      } catch (err) {
        showToast(t('markdown.copyFailedShort'), 'error');
      }
    }
    return;
  }

  // 普通点击：复制 Markdown 表格
  // 1. 新格式：从 data 属性读取
  const full = btn.dataset.tableFull ? decodeURIComponent(btn.dataset.tableFull) : null;
  if (full) {
    copyToClipboard(full, btn);
    showToast(t('markdown.copiedMdTable'));
    return;
  }
  // 2. 旧格式：从 window.__tableBlocks 读取
  const tableIndex = btn.dataset.tableIndex;
  const tableBlock = window.__tableBlocks?.[parseInt(tableIndex)];
  if (tableBlock) {
    copyToClipboard(tableBlock.full, btn);
    showToast(t('markdown.copiedMdTable'));
    return;
  }
  // 3. 最终 fallback：从 DOM 提取表格数据
  const domData = extractTableFromDOM(btn);
  if (domData) {
    copyToClipboard(domData.full, btn);
    showToast(t('markdown.copiedMdTable'));
  }
}

function handleDownloadExcel(btn) {
  // 1. 新格式：从 data 属性读取
  const header = btn.dataset.tableHeader ? decodeURIComponent(btn.dataset.tableHeader) : null;
  const body = btn.dataset.tableBody ? decodeURIComponent(btn.dataset.tableBody) : null;
  if (header && body) {
    downloadTableAsExcel({ header, body });
    return;
  }
  // 2. 旧格式：从 window.__tableBlocks 读取
  const tableIndex = btn.dataset.tableIndex;
  const tableBlock = window.__tableBlocks?.[parseInt(tableIndex)];
  if (tableBlock) {
    downloadTableAsExcel(tableBlock);
    return;
  }
  // 3. 最终 fallback：从 DOM 提取
  const domData = extractTableFromDOM(btn);
  if (domData) {
    downloadTableAsExcel(domData);
  }
}

async function handleExportTableImg(btn) {
  const tableWrapper = btn.closest('.table-container-wrapper');
  if (!tableWrapper) return;

  try {
    const html2canvasFunc = await loadHtml2Canvas();
    if (!html2canvasFunc) {
      showToast(t('markdown.imageExportLibMissing'), 'error');
      return;
    }

    const canvas = await html2canvasFunc(tableWrapper, {
      scale: 2,
      useCORS: true,
      logging: false,
      // 导出图片白底（纸张语义，恒亮，不接主题）
      backgroundColor: '#ffffff'
    });

    const link = document.createElement('a');
    link.download = `table-${Date.now()}.jpg`;
    link.href = canvas.toDataURL('image/jpeg', 0.95);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast(t('markdown.tableImageExported'));
  } catch (err) {
    logger.error('[SidePanel] export tableimage failed:', err);
    showToast(t('markdown.exportImageFailed'), 'error');
  }
}

let toolbarDelegateBound = false;

/**
 * PERF-10：在 document 上以【捕获阶段】绑定一次性委托，统一处理代码/表格工具栏按钮。
 * - 绑 document而非 #chatContainer：与旧实现“document 全表扫描”覆盖面逐字节一致，
 *   能同时盖住消息区与 body 下的摘要弹层（context-indicator）。
 * - 捕获阶段 + stopPropagation：必须。否则委托会晚于“点击即展开”的祖先 handler
 *   （如 .tool-call-result），导致点复制同时把折叠也 toggle（旧逐钮绑定靠钮上的 stopPropagation 阻止）。
 */
function ensureToolbarDelegate() {
  if (toolbarDelegateBound) return;
  if (typeof document === 'undefined' || !document.addEventListener) return;
  toolbarDelegateBound = true;

  document.addEventListener('click', (e) => {
    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;

    const codeBtn = target.closest('.code-copy-btn');
    if (codeBtn) { e.stopPropagation(); handleCodeCopy(codeBtn); return; }
    const mdBtn = target.closest('.copy-md-btn');
    if (mdBtn) { e.stopPropagation(); handleCopyMd(mdBtn, e); return; }
    const excelBtn = target.closest('.download-excel-btn');
    if (excelBtn) { e.stopPropagation(); handleDownloadExcel(excelBtn); return; }
    const imgBtn = target.closest('.export-table-img-btn');
    if (imgBtn) { e.stopPropagation(); handleExportTableImg(imgBtn); return; }
  }, true);
}

export function addTableToolbarEvents() {
  // PERF-10：表格工具栏按钮与代码复制按钮共用同一 document 捕获委托；
  // 保留导出名以兼容历史调用点（如 chat-manager rebind），函数体只负责“确保委托已绑”。
  ensureToolbarDelegate();
}

export function cleanTableForClipboard(element) {
  const clone = element.cloneNode(true);
  clone.querySelectorAll('.table-header-cell-wrapper').forEach(th => {
    const headerText = th.textContent.trim();
    th.innerHTML = '';
    th.textContent = headerText;
    th.classList.remove('table-header-cell-wrapper');
  });
  clone.querySelectorAll('.table-toolbar').forEach(el => el.remove());
  return clone;
}


// ============================================================
// 聊天内文件路径可点击（linkify + 定位到工作目录面板）
// ============================================================
const FILE_EXT_RE = '\\.[A-Za-z0-9]{1,6}';
// 疑似路径：~/… 或 /…、Windows 盘符、含分隔符的相对路径、或 词.扩展名 形式的裸文件名
const PATH_CANDIDATE_RE = new RegExp(
  '(?:~?/[\\w\\-.\\u4e00-\\u9fa5/]+|\\b[A-Za-z]:\\\\[\\w\\-.\\\\\\u4e00-\\u9fa5]+|\\b[\\w\\-.\\u4e00-\\u9fa5]+/[\\w\\-./\\u4e00-\\u9fa5]*' + FILE_EXT_RE + '|\\b[\\w\\-.\\u4e00-\\u9fa5]+' + FILE_EXT_RE + ')',
  'g'
);

/** 从可见文本提取疑似文件路径 token（去 URL、去纯目录） */
export function extractPathCandidates(text) {
  if (!text) return [];
  const noUrl = text.replace(/\bhttps?:\/\/\S+/gi, ' ');
  const out = [];
  let m;
  PATH_CANDIDATE_RE.lastIndex = 0;
  while ((m = PATH_CANDIDATE_RE.exec(noUrl)) !== null) {
    const tok = m[0].replace(/[，。、)（）\s]+$/, '');
    if (!tok) continue;
    // 纯数字点分 token（可带 v 前缀）按版本号处理，不作为裸文件名
    if (/^v?\d+(?:\.\d+)+$/.test(tok)) continue;
    if (/\/$/.test(tok) && !new RegExp(FILE_EXT_RE + '$').test(tok)) continue;
    if (!/[.\\/~]/.test(tok)) continue;
    if (!out.includes(tok)) out.push(tok);
  }
  return out;
}

function normalizeForMatch(p) { return (p || '').replace(/\\/g, '/').replace(/\/+/g, '/'); }

/**
 * 一轮渲染内共享的文件链接探测上下文
 *
 * 背景：切换会话时每条消息都会调用 applyFilePathLinks，旧实现每条都 getAgentStatusDetail()
 * = 每条一次 GET /api/status/detail（工具类长会话上百条消息 = 上百个请求 + 上百次 JSON 解析）。
 * 这里把「同一轮渲染内的根路径探测」合并成一次，并顺带记忆路径解析结果。
 *
 * 刻意不做长期缓存：探测本身仍是实时请求，Agent 不可达时照样拿不到根 → fail-closed 语义不变。
 * @param {Object} options
 * @param {string|null} options.sessionId - 本轮对应的会话（按该会话的工作目录探测）
 * @param {() => string|null} [options.getSessionId] - 取当前激活会话；切换后本轮结果作废
 */
export function createFileLinkContext({ sessionId = null, getSessionId = null } = {}) {
  let rootPromise = null;
  const pathCache = new Map();
  return {
    sessionId,
    pathCache,
    /** 本轮是否已因切换会话而失效 */
    isStale() {
      if (!sessionId || typeof getSessionId !== 'function') return false;
      return getSessionId() !== sessionId;
    },
    /** 本轮共享的根路径探测（单飞：第一次调用发起，后续复用同一个 Promise） */
    ensureRoot() {
      if (!rootPromise) {
        rootPromise = (async () => {
          try {
            const wm = await import('./workspace-manager.js');
            const detail = await wm.getAgentStatusDetail(sessionId || undefined);
            return detail && detail.workdir ? detail.workdir : null;
          } catch {
            return null;
          }
        })();
      }
      return rootPromise;
    },
  };
}

/** 把消息内有效文件路径包成可点击链接 */
export async function applyFilePathLinks(messageEl, validPaths = [], linkCtx = null) {
  if (!messageEl) return;
  const body = messageEl.querySelector('.markdown-body') || messageEl;
  const validNorm = new Set((validPaths || []).map(normalizeForMatch));
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      if (!n.nodeValue || !n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      const parent = n.parentNode;
      if (!parent || !parent.closest) return NodeFilter.FILTER_REJECT;
      // 排除链接/代码块/脚本样式/已转链接（closest 覆盖 pre>code 的文本节点，其直接父是 code 非 pre）
      if (parent.closest('a, pre, code, script, style, .chat-file-link')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const textNodes = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode);
  const allCandidates = new Set();
  for (const n of textNodes) for (const c of extractPathCandidates(n.nodeValue)) allCandidates.add(c);
  if (allCandidates.size === 0) return;
  const needCheck = [...allCandidates].filter(c => !validNorm.has(normalizeForMatch(c)));
  const existSet = new Set();
  if (needCheck.length > 0) {
    try {
      // 本轮已因切换会话而失效：旧 DOM 即将被替换，不再用旧会话的根做判定
      if (linkCtx && typeof linkCtx.isStale === 'function' && linkCtx.isStale()) return;
      let root = null;
      // 用实时探测（不经模块级缓存）拿根路径：Agent 不可达时返回 null → 天然 fail-closed，
      // 避免「曾连过→缓存 root→Agent 掉线→CHECK_FILES_EXIST fail-open」把不存在的路径误转链。
      // 批量渲染时由 linkCtx 把整轮的探测合并成一次（探测仍实时，语义不变）。
      if (linkCtx && typeof linkCtx.ensureRoot === 'function') {
        root = await linkCtx.ensureRoot();
      } else {
        try { const wm = await import('./workspace-manager.js'); const detail = await wm.getAgentStatusDetail(); if (detail && detail.workdir) root = detail.workdir; } catch { /* 未知根则不纳入非可信候选 */ }
      }
      // 动态导入规避 markdown-render <-> workspace-panel 循环依赖
      const wp = await import('./workspace-panel.js');
      const normRoot = root ? normalizeForMatch(root) : null;
      // 同一轮内相同 token 只解析一次（缓存 Promise，并发调用也能命中）
      const resolveOne = (c) => {
        if (linkCtx && linkCtx.pathCache) {
          const cached = linkCtx.pathCache.get(c);
          if (cached) return cached;
          const p = wp.resolveWorkspaceAbsolutePath(c).catch(() => null);
          linkCtx.pathCache.set(c, p);
          return p;
        }
        return wp.resolveWorkspaceAbsolutePath(c).catch(() => null);
      };
      const resolved = await Promise.all(needCheck.map(resolveOne));
      const checkable = [];
      for (let i = 0; i < needCheck.length; i++) {
        const rp = resolved[i];
        // fail-closed：仅当工作目录根已知且解析后的绝对路径确在根内才纳入校验（目录外/无法解析一律跳过）
        if (!normRoot || !rp) continue;
        const nrp = normalizeForMatch(rp);
        if (nrp !== normRoot && !nrp.startsWith(normRoot.endsWith('/') ? normRoot : normRoot + '/')) continue;
        checkable.push({ token: needCheck[i], path: rp });
      }
      if (checkable.length) {
        // 与同批渲染的其他消息合并成一次 IPC（切换会话时可能有上百条消息同时校验）
        const results = await checkFilesExistBatched(checkable.map(x => x.path));
        // 对失败/离线 fail-open（无结果），故仅在明确 results===true 才判存在
        for (const x of checkable) if (results[x.path] === true) existSet.add(normalizeForMatch(x.token));
      }
    } catch { /* 校验失败：仅可信产物路径转链接 */ }
  }
  const clickable = (token) => validNorm.has(normalizeForMatch(token)) || existSet.has(normalizeForMatch(token));
  const linkTitle = t('chat.fileLinkTitle');
  for (const node of textNodes) {
    const val = node.nodeValue;
    const cands = extractPathCandidates(val).filter(clickable);
    if (cands.length === 0) continue;
    const sorted = cands.slice().sort((a, b) => b.length - a.length);
    const frag = document.createDocumentFragment();
    let rest = val;
    while (rest.length) {
      let earliest = -1, hit = null;
      for (const c of sorted) {
        const idx = rest.indexOf(c);
        if (idx !== -1 && (earliest === -1 || idx < earliest)) { earliest = idx; hit = c; }
      }
      if (earliest === -1) { frag.appendChild(document.createTextNode(rest)); break; }
      if (earliest > 0) frag.appendChild(document.createTextNode(rest.slice(0, earliest)));
      const span = document.createElement('span');
      span.className = 'chat-file-link';
      span.setAttribute('data-path', hit);
      span.setAttribute('title', linkTitle);
      span.textContent = hit;
      frag.appendChild(span);
      rest = rest.slice(earliest + hit.length);
    }
    if (node.parentNode) node.parentNode.replaceChild(frag, node);
  }
}

let fileLinkDelegateBound = false;
/** 绑定一次性的文件链接点击委托 */
export function bindFileLinkDelegate() {
  if (fileLinkDelegateBound) return;
  fileLinkDelegateBound = true;
  document.addEventListener('click', async (e) => {
    const link = e.target.closest && e.target.closest('.chat-file-link');
    if (!link) return;
    const path = link.getAttribute('data-path');
    if (!path) return;
    try {
      const wp = await import('./workspace-panel.js');
      await wp.locateFileInWorkspace(path);
    } catch {
      showToast(t('chat.fileLinkFailed'), 'error');
    }
  }, true);
}
