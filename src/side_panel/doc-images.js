// src/side_panel/doc-images.js - 文档内嵌图片：浏览器端抽取 / 视觉转述 / 清单块 / 快照中转
// 开关唯一入口：state.enableImageInput（不新增配置项）
// 尺寸解析与 docx 编号算法与 agent/src/documents/image-extractor.js 双端同步，修改需同时改
import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';
import { decodeSecret } from '../shared/secret.js';
import { callChatCompletion, readStreamEnabledFromStorage } from '../shared/chat-client.js';
import { recordTokenUsage } from '../background/token-recorder.js';

registerTranslations('zh', {
  docImages: {
    header: '[文档图片: 共 {total} 张，已描述 {described} 张]',
    page: '｜第{page}页',
    sheetLoc: '｜工作表{sheet}!{cell}',
    lineDescribed: '〔图片{index}{loc}〕{desc}',
    lineTool: '〔图片{index}{loc}〕未描述，可调用 read_image(file="{file}", image={index}) 查看。',
    truncated: '[另有 {count} 张图未抽取，超出单文档 20 张上限]',
    describePrompt: '请客观描述这张图片的内容，并转录其中全部可读文字（OCR），不超过 300 字。',
    previewDescribed: '已描述 {described}/{total}',
    previewDeepReadable: ' · 可深读 {count}',
    previewCompact: '📷 {described}/{total}',
    previewCompactDeep: ' · {count}',
    previewFail: '📷 图片抽取失败',
    previewOff: '图片不会被识别（可在设置中开启图片识别）',
    chatImageHint: '[对话图片 {start}-{end} / chat-images] 这 {count} 张图只随本条消息发出，后续轮次不会再发送；需要复查时调用 read_image(file="{file}", image=N) 重新看图，N 取 {start}~{end}。',
  },
});
registerTranslations('en', {
  docImages: {
    header: '[Document images: {total} total, {described} described]',
    page: ' | p.{page}',
    sheetLoc: ' | sheet {sheet}!{cell}',
    lineDescribed: '[Image {index}{loc}] {desc}',
    lineTool: '[Image {index}{loc}] not described; call read_image(file="{file}", image={index}) to view.',
    truncated: '[{count} more images were not extracted due to the 20-image limit]',
    describePrompt: 'Describe this image objectively and transcribe all readable text (OCR) in it, within 300 words.',
    previewDescribed: 'described {described}/{total}',
    previewDeepReadable: ' · {count} deep-readable',
    previewCompact: '📷 {described}/{total}',
    previewCompactDeep: ' · {count}',
    previewFail: '📷 image extraction failed',
    previewOff: 'Images will not be recognized (enable image recognition in settings)',
    chatImageHint: '[Chat images {start}-{end} / chat-images] These {count} image(s) travel with this message only and are stripped from later turns; call read_image(file="{file}", image=N) to look at image N again, N = {start}~{end}.',
  },
});

export const VISION_CONSTANTS = {
  DESCRIBE_LIMIT: 2, // 上传时预转述的最大张数
  MAX_IMAGE_BYTES: 200 * 1024, // 单图压缩后送视觉上限
  MAX_IMAGES: 20, // 单文档抠图上限
  MAX_RAW_BYTES: 5 * 1024 * 1024, // 单图原始字节上限
  SNAPSHOT_BUDGET: 4 * 1024 * 1024, // session 快照中转预算
  SNAPSHOT_IMAGE_MAX_BYTES: 96 * 1024, // 快照副本单图上限（小于视觉转述图，避免单文档打爆快照预算）
  SNAPSHOT_IMAGE_MAX_DIM: 900, // 快照副本压缩边长
  SNAPSHOT_IMAGE_QUALITY: 0.55, // 快照副本压缩质量
  MAX_CHAT_IMAGE_SNAPSHOT: 24, // 对话贴图落快照上限（按字节预算动态淘汰，超上限丢最旧但不重排）
  MAX_SESSION_DOC_FILES: 6, // 会话内跨消息留存的文档图条目上限（超了丢最旧）
  SCANNED_PAGE_TEXT_THRESHOLD: 50, // 页文本层低于此字符数视为扫描件候选
};

const MIME_BY_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };

export function dataUrlBytes(dataUrl) {
  const b64 = String(dataUrl || '').split(',')[1] || '';
  return Math.floor((b64.length * 3) / 4);
}

export function bytesToDataUrl(bytes, mimeType) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

/** PNG IHDR / JPEG SOF0-2 头解析尺寸；解析失败返回 0x0（与 agent 端算法一致） */
export function readImageDimensions(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50) {
    return { width: dv.getUint32(16), height: dv.getUint32(20) };
  }
  if (buf.length > 9 && buf[0] === 0xff && buf[1] === 0xd8) {
    for (let p = 2; p < buf.length - 9; ) {
      if (buf[p] !== 0xff) { p++; continue; }
      const marker = buf[p + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: dv.getUint16(p + 5), width: dv.getUint16(p + 7) };
      }
      p += 2 + dv.getUint16(p + 2);
    }
  }
  return { width: 0, height: 0 };
}

/**
 * docx 抠图（浏览器端）：word/media/* 按 document.xml r:embed 出现顺序编号
 * @param {File} file
 * @param {{ maxImages?: number }} [opts]
 * @returns {Promise<{ images: Array<object>, truncated: number, skipped: number }>}
 */
export async function extractDocxImagesFromFile(file, opts = {}) {
  const maxImages = opts.maxImages || VISION_CONSTANTS.MAX_IMAGES;
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(file);
  const docEntry = zip.file('word/document.xml');
  const relsEntry = zip.file('word/_rels/document.xml.rels');
  if (!docEntry || !relsEntry) return { images: [], truncated: 0, skipped: 0 };

  const relMap = new Map();
  for (const m of (await relsEntry.async('string')).matchAll(/<Relationship\b[^>]*>/g)) {
    const id = m[0].match(/Id="([^"]+)"/)?.[1];
    const target = m[0].match(/Target="([^"]+)"/)?.[1];
    if (id && target && /media\//i.test(target)) relMap.set(id, 'word/media/' + target.split('/').pop());
  }
  const ordered = [];
  const seen = new Set();
  for (const m of (await docEntry.async('string')).matchAll(/r:embed="(rId\d+)"/g)) {
    const t = relMap.get(m[1]);
    if (t && !seen.has(t)) { seen.add(t); ordered.push(t); }
  }

  const images = [];
  let truncated = 0;
  let skipped = 0;
  for (const entryName of ordered) {
    const ext = entryName.split('.').pop().toLowerCase();
    if (!MIME_BY_EXT[ext]) { skipped++; continue; }
    if (images.length >= maxImages) { truncated++; continue; }
    const entry = zip.file(entryName);
    if (!entry) { skipped++; continue; }
    const bytes = await entry.async('uint8array');
    if (bytes.length > VISION_CONSTANTS.MAX_RAW_BYTES) { skipped++; continue; }
    const { width, height } = readImageDimensions(bytes);
    images.push({
      index: images.length + 1,
      page: null,
      mimeType: MIME_BY_EXT[ext],
      bytes: bytes.length,
      width,
      height,
      dataUrl: bytesToDataUrl(bytes, MIME_BY_EXT[ext]),
      kind: 'embedded',
    });
  }
  return { images, truncated, skipped };
}

/** 0-based 列/行 → A1 单元格表示（列超 26 递入双字母） */
function cellRef(col, row) {
  let s = '';
  let c = col + 1;
  while (c > 0) {
    const rem = (c - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    c = Math.floor((c - 1) / 26);
  }
  return `${s}${row + 1}`;
}

/**
 * xlsx 抠图（浏览器端）：浮动图片（drawing anchor）按 sheet 声明顺序 + anchor 顺序编号
 * 链路：workbook.xml(sheet顺) → workbook rels(rid→sheet 文件) → sheet rels(drawing 文件)
 *   → drawing(anchors + xdr:from 定位) → drawing rels(rid→media) → xl/media/*
 * 单元格内嵌图（rich value / vm 属性）不在本功能范围；旧版 .xls 非 zip 安全空返
 * @param {File} file
 * @param {{ maxImages?: number }} [opts]
 * @returns {Promise<{ images: Array<object>, truncated: number, skipped: number }>}
 */
export async function extractXlsxImagesFromFile(file, opts = {}) {
  const maxImages = opts.maxImages || VISION_CONSTANTS.MAX_IMAGES;
  const JSZip = (await import('jszip')).default;
  let zip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    return { images: [], truncated: 0, skipped: 0 }; // 非 zip（如老 .xls）：空清单不报错
  }
  const wbEntry = zip.file('xl/workbook.xml');
  const wbRelsEntry = zip.file('xl/_rels/workbook.xml.rels');
  if (!wbEntry || !wbRelsEntry) return { images: [], truncated: 0, skipped: 0 };

  const readRelTargets = async (entry, typeRe) => {
    const map = new Map();
    if (!entry) return map;
    for (const m of (await entry.async('string')).matchAll(/<Relationship\b[^>]*>/g)) {
      const id = m[0].match(/Id="([^"]+)"/)?.[1];
      const type = m[0].match(/Type="([^"]+)"/)?.[1] || '';
      const target = m[0].match(/Target="([^"]+)"/)?.[1];
      if (id && target && typeRe.test(type)) map.set(id, target);
    }
    return map;
  };

  // 关系 Target → zip 条目名：OOXML 允许绝对形式 /xl/...（部分导出器如此），
  // 一律加 'xl/' 前缀会拼出 xl/xl/... 静默抽 0 张；绝对形式去首斜杠后已是包内路径
  const resolveRelTarget = (t) => {
    const s = String(t || '');
    if (s.startsWith('/')) return s.replace(/^\/+/, '');
    return 'xl/' + s.replace(/^\.\.\//, '');
  };

  // 按 workbook 声明顺序整理 sheet → 文件路径
  const wbRels = await readRelTargets(wbRelsEntry, /worksheet$/);
  const wbXml = await wbEntry.async('string');
  const sheetOrder = [];
  for (const m of wbXml.matchAll(/<sheet\b[^>]*>/g)) {
    const name = m[0].match(/name="([^"]+)"/)?.[1];
    const rid = m[0].match(/r:id="([^"]+)"/)?.[1];
    const target = rid && wbRels.get(rid);
    if (name && target) sheetOrder.push({ name, file: resolveRelTarget(target) });
  }

  const images = [];
  let truncated = 0;
  let skipped = 0;
  const seen = new Set(); // 同一张图多锚点去重（同 docx 语义）
  for (const sheet of sheetOrder) {
    const sheetRelsEntry = zip.file(`xl/worksheets/_rels/${sheet.file.split('/').pop()}.rels`);
    const drawingTargets = await readRelTargets(sheetRelsEntry, /drawing$/);
    for (const relTarget of drawingTargets.values()) {
      const drawingFile = resolveRelTarget(relTarget);
      const drawingEntry = zip.file(drawingFile);
      if (!drawingEntry) continue;
      const imgRels = await readRelTargets(zip.file(drawingFile.replace('drawings/', 'drawings/_rels/') + '.rels'), /image$/);
      const drawingXml = await drawingEntry.async('string');
      for (const a of drawingXml.matchAll(/<[a-z]+:(?:oneCellAnchor|twoCellAnchor|absoluteAnchor)\b[\s\S]*?<\/[a-z]+:(?:oneCellAnchor|twoCellAnchor|absoluteAnchor)>/g)) {
        const rid = a[0].match(/r:embed="(rId\d+)"/)?.[1];
        if (!rid) continue;
        const target = imgRels.get(rid);
        if (!target) { skipped++; continue; }
        const entryName = resolveRelTarget(target);
        const ext = entryName.split('.').pop().toLowerCase();
        if (!MIME_BY_EXT[ext]) { skipped++; continue; }
        if (seen.has(entryName)) continue;
        seen.add(entryName);
        const col = Number(a[0].match(/<xdr:from>[\s\S]*?<xdr:col>(\d+)<\/xdr:col>/)?.[1] ?? 0);
        const row = Number(a[0].match(/<xdr:from>[\s\S]*?<xdr:row>(\d+)<\/xdr:row>/)?.[1] ?? 0);
        if (images.length >= maxImages) { truncated++; continue; }
        const entry = zip.file(entryName);
        if (!entry) { skipped++; continue; }
        const bytes = await entry.async('uint8array');
        if (bytes.length > VISION_CONSTANTS.MAX_RAW_BYTES) { skipped++; continue; }
        const { width, height } = readImageDimensions(bytes);
        images.push({
          index: images.length + 1,
          page: null,
          sheet: sheet.name,
          cell: cellRef(col, row),
          mimeType: MIME_BY_EXT[ext],
          bytes: bytes.length,
          width,
          height,
          dataUrl: bytesToDataUrl(bytes, MIME_BY_EXT[ext]),
          kind: 'embedded',
        });
      }
    }
  }
  return { images, truncated, skipped };
}

// —— 真实编码器（浏览器运行时；单测注入假实现） ——
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

async function defaultEncodeRgbaToPng({ data, width, height }) {
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return await blobToDataUrl(await canvas.convertToBlob({ type: 'image/png' }));
}

/** 整页渲染 JPEG + 4x4 采样空白探测（纯白页返回 blank） */
async function defaultRenderPageToJpeg(page, scale = 1.5) {
  const vp = page.getViewport({ scale });
  const canvas = new OffscreenCanvas(Math.floor(vp.width), Math.floor(vp.height));
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 4; gx++) {
      const x = Math.floor((canvas.width * (gx + 0.5)) / 4);
      const y = Math.floor((canvas.height * (gy + 0.5)) / 4);
      const i = (y * canvas.width + x) * 4;
      if (d[i] < 245 || d[i + 1] < 245 || d[i + 2] < 245) {
        return {
          dataUrl: await blobToDataUrl(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 })),
          width: canvas.width,
          height: canvas.height,
        };
      }
    }
  }
  return { dataUrl: '', width: canvas.width, height: canvas.height, blank: true };
}

async function bitmapToDataUrl(bitmap) {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  return await blobToDataUrl(await canvas.convertToBlob({ type: 'image/png' }));
}

/** pdf.js v3：objs.get 回调式取解码对象，10s 超时保护 */
async function resolveObjName(page, name) {
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('image obj timeout')), 10000);
    page.objs.get(name, (obj) => { clearTimeout(timer); resolve(obj); });
  });
}

/** 仅接受 RGBA 位图 / bitmap；灰度、索引色第一期跳过 */
async function normalizeImageObject(obj) {
  const resolved = await obj; // v3 下可能是 Promise
  if (!resolved) return null;
  if (resolved.bitmap) return { bitmap: resolved.bitmap, width: resolved.bitmap.width, height: resolved.bitmap.height };
  if (resolved.data && resolved.width && resolved.height
    && resolved.data.length === resolved.width * resolved.height * 4) {
    return { data: resolved.data, width: resolved.width, height: resolved.height };
  }
  return null;
}

/**
 * pdf 抠图（两端统一在插件端浏览器执行）：operatorList 抓位图 + 扫描件整页渲染兜底
 * @param {File} file
 * @param {{ maxImages?: number }} [opts]
 * @param {{ encodeRgbaToPng?: Function, renderPageToJpeg?: Function }} [deps] 单测注入
 */
export async function extractPdfImagesFromFile(file, opts = {}, deps = {}) {
  const encodeRgbaToPng = deps.encodeRgbaToPng || defaultEncodeRgbaToPng;
  const renderPageToJpeg = deps.renderPageToJpeg || defaultRenderPageToJpeg;
  const maxImages = opts.maxImages || VISION_CONSTANTS.MAX_IMAGES;

  const pdfjsLib = await import('pdfjs-dist');
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'libs/pdf.worker.min.js';
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;

  const images = [];
  let truncated = 0;
  let skipped = 0;
  const seenHash = new Set();

  for (let p = 1; p <= pdf.numPages; p++) {
    if (images.length >= maxImages) { truncated++; continue; }
    const page = await pdf.getPage(p);
    const ops = await page.getOperatorList();
    let embeddedInPage = 0;
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      if (fn !== pdfjsLib.OPS.paintImageXObject && fn !== pdfjsLib.OPS.paintInlineImageXObject) continue;
      if (images.length >= maxImages) { truncated++; continue; }
      try {
        const arg = ops.argsArray[i][0];
        const obj = typeof arg === 'string' ? await resolveObjName(page, arg) : arg;
        const normalized = await normalizeImageObject(obj);
        if (!normalized) { skipped++; continue; }
        const hash = normalized.bitmap
          ? `bm:${normalized.width}x${normalized.height}`
          : `${normalized.width}x${normalized.height}:${normalized.data.length}`;
        if (seenHash.has(hash)) continue; // 重复 XObject 引用去重
        seenHash.add(hash);
        const dataUrl = normalized.bitmap
          ? await bitmapToDataUrl(normalized.bitmap)
          : await encodeRgbaToPng(normalized);
        images.push({
          index: images.length + 1,
          page: p,
          mimeType: 'image/png',
          bytes: dataUrlBytes(dataUrl),
          width: normalized.width,
          height: normalized.height,
          dataUrl,
          kind: 'embedded',
        });
        embeddedInPage++;
      } catch (err) {
        logger.warn('doc-images: pdf obj resolve failed', String(err?.message || err));
        skipped++;
      }
    }
    // 扫描件兜底：无内嵌位图 + 文本层稀少 → 整页渲染
    if (embeddedInPage === 0) {
      const textContent = await page.getTextContent();
      const textLen = (textContent.items || []).reduce((s, it) => s + ((it && it.str) || '').length, 0);
      if (textLen < VISION_CONSTANTS.SCANNED_PAGE_TEXT_THRESHOLD) {
        try {
          const rendered = await renderPageToJpeg(page);
          if (!rendered.blank && rendered.dataUrl) {
            images.push({
              index: images.length + 1,
              page: p,
              mimeType: 'image/jpeg',
              bytes: dataUrlBytes(rendered.dataUrl),
              width: rendered.width,
              height: rendered.height,
              dataUrl: rendered.dataUrl,
              kind: 'scanned-page',
            });
          }
        } catch (err) {
          logger.warn('doc-images: page render failed', String(err?.message || err));
          skipped++;
        }
      }
    }
  }
  return { images, truncated, skipped };
}

// —— 压缩（真实环境 createImageBitmap+OffscreenCanvas；canvas 分支单测不覆盖，Task 9 视觉验证） ——
async function defaultToJpeg(dataUrl, maxDim, quality) {
  const resp = await fetch(dataUrl); // side panel 可 fetch data: URL
  const bitmap = await createImageBitmap(await resp.blob());
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { dataUrl: await blobToDataUrl(await canvas.convertToBlob({ type: 'image/jpeg', quality })), width: canvas.width, height: canvas.height };
}

/**
 * 压缩到单图视觉上限；5 轮降级（先降 quality 后缩尺寸）仍超 → null（放弃实体，清单保留元信息）
 * @param {string} dataUrl
 * @param {{ toJpeg?: Function }} [deps] 单测注入 (dataUrl, maxDim, quality) → Promise<{dataUrl}|null>
 */
export async function compressForVision(dataUrl, deps = {}) {
  const toJpeg = deps.toJpeg || defaultToJpeg;
  const maxBytes = deps.maxBytes || VISION_CONSTANTS.MAX_IMAGE_BYTES;
  let maxDim = deps.maxDim || 1024;
  let quality = deps.quality || 0.65;
  for (let i = 0; i < 5; i++) {
    let out;
    try { out = await toJpeg(dataUrl, maxDim, quality); } catch { return null; }
    if (!out || !out.dataUrl) return null;
    if (dataUrlBytes(out.dataUrl) <= maxBytes) return out.dataUrl;
    if (quality > 0.3) quality = Math.round((quality - 0.15) * 100) / 100;
    else maxDim = Math.floor(maxDim * 0.75);
  }
  return null;
}

// —— 视觉配置（回落链与 tool-executor.js analyzeScreenshotWithVision / chat-manager 选模一致） ——
export async function getVisionConfig() {
  const cfg = await new Promise((r) => chrome.storage.local.get(['imageApiBase', 'imageApiKey', 'imageModelName', 'apiBase', 'apiKey', 'modelName'], r));
  return {
    apiBase: cfg.imageApiBase || cfg.apiBase || '',
    apiKey: decodeSecret(cfg.imageApiKey) || decodeSecret(cfg.apiKey) || '',
    model: cfg.imageModelName || cfg.modelName || '',
  };
}

/**
 * 前 count 张并发送视觉模型转述；失败置 null 不抛
 * @param {Array<{index: number, dataUrl?: string}>} images
 * @param {number} [count]
 * @param {(index:number, desc:string|null)=>void} [onEach] 每张完成即回调（乱序），供上层增量写入、发送不必等全部
 * @returns {Promise<Record<number, string|null>>}
 */
export async function describeImages(images, count = VISION_CONSTANTS.DESCRIBE_LIMIT, onEach) {
  const out = {};
  if (!images || images.length === 0) return out;
  const { apiBase, apiKey, model } = await getVisionConfig();
  const targets = images.filter((im) => im.dataUrl).slice(0, count);
  const report = (index, desc) => {
    out[index] = desc;
    if (onEach) { try { onEach(index, desc); } catch { /* 回调异常不影响转述 */ } }
  };
  if (!apiBase) {
    targets.forEach((im) => report(im.index, null));
    return out;
  }
  // 前 count 张并发转述（把最坏 N×60s 压到约 60s）；每张完成即回调，供上层增量使用
  await Promise.all(targets.map(async (img) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      // 跟随流式总开关：部分企业网关会在非流式请求上追加 stream_options 导致报错
      const { ok, data } = await callChatCompletion(`${apiBase}/chat/completions`, {
        headers,
        body: {
          model,
          max_tokens: 800,
          messages: [{
            role: 'user',
            content: [
              { type: 'text', text: t('docImages.describePrompt') },
              { type: 'image_url', image_url: { url: img.dataUrl, detail: 'auto' } },
            ],
          }],
        },
        useStream: await readStreamEnabledFromStorage(),
        signal: controller.signal,
      });
      Promise.resolve(recordTokenUsage({
        sessionId: 'aux_global',
        model,
        usage: data?.usage,
        callType: 'doc_image_describe',
        category: 'aux',
      })).catch(() => {});
      report(img.index, ok ? (data.choices?.[0]?.message?.content || null) : null);
    } catch (err) {
      logger.warn('doc-images: describe failed', String(err?.message || err));
      report(img.index, null);
    } finally {
      clearTimeout(timer);
    }
  }));
  return out;
}

/**
 * 消息内联图片清单块（spec §5）；无图返空串
 * @param {{ images: Array<object>, imageDescriptions?: Record<number, string>, truncated?: number }} fileEntry
 * @param {string} fileName
 */
export function buildImageBlock(fileEntry, fileName) {
  const images = fileEntry.images || [];
  if (images.length === 0) return '';
  const descs = fileEntry.imageDescriptions || {};
  const described = images.filter((im) => descs[im.index]).length;
  const lines = [t('docImages.header', { total: images.length, described })];
  for (const im of images) {
    const loc = im.page ? t('docImages.page', { page: im.page })
      : (im.sheet ? t('docImages.sheetLoc', { sheet: im.sheet, cell: im.cell || '' }) : '');
    if (descs[im.index]) {
      lines.push(t('docImages.lineDescribed', { index: im.index, loc, desc: String(descs[im.index]).trim() }));
    } else {
      lines.push(t('docImages.lineTool', { index: im.index, loc, file: fileName }));
    }
  }
  if (fileEntry.truncated > 0) lines.push(t('docImages.truncated', { count: fileEntry.truncated }));
  return '\n\n' + lines.join('\n');
}

/**
 * 附件预览 📷 状态行计数：已描述 / 总数 / 可深读
 * 可深读 = 未转述但已抽出且能取到图（本地 dataUrl / agent 落盘 path）的张数，overLimit 不计
 */
function previewCounts(fileEntry) {
  const images = fileEntry.images || [];
  const descs = fileEntry.imageDescriptions || {};
  const described = images.filter((im) => descs[im.index]).length;
  const deepReadable = images.filter((im) => !descs[im.index] && !im.overLimit && (im.dataUrl || im.path)).length;
  return { described, total: images.length, deepReadable };
}

/**
 * 完整文案（供悬停 title）：已描述 x/总 · 可深读 N
 * @param {{ images?: Array<object>, imageDescriptions?: Record<number, string>, imageStatus?: string }} fileEntry
 */
export function buildPreviewStatusText(fileEntry) {
  if (fileEntry.imageStatus === 'error') return t('docImages.previewFail');
  const { described, total, deepReadable } = previewCounts(fileEntry);
  let text = t('docImages.previewDescribed', { described, total });
  if (deepReadable > 0) text += t('docImages.previewDeepReadable', { count: deepReadable });
  return text;
}

/**
 * 紧凑文案（平时可见，省宽）：📷 x/总 · N（仅留数字，文字说明移到悬停 title）
 * @param {{ images?: Array<object>, imageDescriptions?: Record<number, string>, imageStatus?: string }} fileEntry
 */
export function buildPreviewCompactText(fileEntry) {
  if (fileEntry.imageStatus === 'error') return t('docImages.previewFail');
  const { described, total, deepReadable } = previewCounts(fileEntry);
  let text = t('docImages.previewCompact', { described, total });
  if (deepReadable > 0) text += t('docImages.previewCompactDeep', { count: deepReadable });
  return text;
}

// —— 快照中转（background 侧 read_image 取图）——
// 存储拆分：每会话独立 key（_docImageSnapshot:<sessionId>）承载大体积图片数据，
// 索引 key 只记录各会话 updatedAt/bytes 供预算淘汰；旧版单 key 仅作读兜底，写入时迁移。
// 会话条目结构 { updatedAt, files: [{ name, imageSource, updatedAt?, contentSig?, evictedIndexes?, images: [{ index, page, path?, dataUrl? }] }] }
const SNAPSHOT_KEY = '_docImageSnapshot'; // 旧版单 key（读兜底 + 迁移源）
const SNAPSHOT_INDEX_KEY = '_docImageSnapshotIndex';
const SNAPSHOT_SESSION_PREFIX = '_docImageSnapshot:';

export function sessionSnapshotKey(sessionId) {
  return SNAPSHOT_SESSION_PREFIX + sessionId;
}

function storageGetLocal(keys) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v || {}); } };
    try {
      const ret = chrome.storage.local.get(keys, done);
      if (ret && typeof ret.then === 'function') ret.then(done, () => done({}));
    } catch { done({}); }
  });
}

function storageSetLocal(obj) {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => { if (!settled) { settled = true; resolve(); } };
    try {
      const ret = chrome.storage.local.set(obj, done);
      if (ret && typeof ret.then === 'function') ret.then(done, done);
    } catch { done(); }
  });
}

function storageRemoveLocal(keys) {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => { if (!settled) { settled = true; resolve(); } };
    try {
      const ret = typeof chrome.storage.local.remove === 'function' ? chrome.storage.local.remove(keys, done) : null;
      if (ret && typeof ret.then === 'function') ret.then(done, done);
      else if (!chrome.storage.local.remove) {
        // 测试桩未提供 remove 时退回写 undefined 语义（真实环境 full API 始终有 remove）
        const patch = {};
        for (const k of [].concat(keys)) patch[k] = undefined;
        chrome.storage.local.set(patch, done);
      }
    } catch { done(); }
  });
}

// 写入串行队列：避免多会话并发发送时 read-modify-write 互相覆盖快照
let snapshotWriteChain = Promise.resolve();
function enqueueSnapshotWrite(task) {
  const run = snapshotWriteChain.then(task, task);
  snapshotWriteChain = run.catch(() => {});
  return run;
}

function snapshotEntryBytes(e) {
  return (e?.files || []).reduce((s, f) => s + ((f.images || []).reduce(
    (is, im) => is + (im && im.dataUrl ? dataUrlBytes(im.dataUrl) : 0), 0,
  )), 0);
}

function hashString(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${(h >>> 0).toString(36)}:${s.length}`;
}

/** 文档内容指纹：同内容重贴复用旧条目与序号，不同内容分配新别名避免旧线索错位 */
function fileContentSig(images) {
  const parts = (Array.isArray(images) ? images : []).map((im) => (
    [im?.index, im?.page ?? '', im?.path || '', hashString(im?.dataUrl || '')].join('/')
  ));
  return hashString(parts.join('|'));
}

function legacyImagesMatch(prevImages, freshImages) {
  if (!Array.isArray(prevImages) || prevImages.length !== freshImages.length) return false;
  for (let i = 0; i < prevImages.length; i += 1) {
    const a = prevImages[i];
    const b = freshImages[i];
    if (!a || !b) return false;
    if (a.index !== b.index || (a.page ?? null) !== (b.page ?? null)) return false;
    if ((a.path || '') !== (b.path || '')) return false;
    if (a.dataUrl && b.dataUrl && a.dataUrl !== b.dataUrl) return false;
  }
  return true;
}

function toSnapshotImages(images) {
  return (Array.isArray(images) ? images : []).map((im) => {
    const c = { index: im.index, page: im.page ?? null };
    if (im.path) c.path = im.path;
    // 快照存较小副本，避免单文档多图撞 4MB 预算；旧数据没有 snapshotDataUrl 时回落 dataUrl
    const dataUrl = im.snapshotDataUrl || im.dataUrl;
    if (dataUrl) c.dataUrl = dataUrl;
    return c;
  });
}

function refreshEntryImages(entry, freshImages) {
  const byIndex = new Map(freshImages.map((im) => [im.index, im]));
  const evicted = new Set(Array.isArray(entry.evictedIndexes) ? entry.evictedIndexes : []);
  entry.images = (entry.images || []).map((old) => {
    const fresh = byIndex.get(old.index);
    if (!fresh) return old;
    if (fresh.dataUrl) {
      old.dataUrl = fresh.dataUrl;
      evicted.delete(old.index);
    }
    if (fresh.path) old.path = fresh.path;
    if (fresh.page != null) old.page = fresh.page;
    return old;
  });
  if (evicted.size > 0) entry.evictedIndexes = Array.from(evicted);
  else delete entry.evictedIndexes;
}

function markEvicted(fileEntry, index) {
  if (index == null) return;
  const list = Array.isArray(fileEntry.evictedIndexes) ? fileEntry.evictedIndexes : (fileEntry.evictedIndexes = []);
  if (!list.includes(index)) list.push(index);
}

/** 当前会话超预算时逐张淘汰最旧图片（只删 dataUrl 保留占位与序号），优先保住最近一轮的图 */
function trimSessionEntryToBudget(entry, budget) {
  let total = snapshotEntryBytes(entry);
  if (total <= budget) return total;
  const candidates = [];
  (entry.files || []).forEach((f, filePos) => {
    const age = Number.isFinite(f?.updatedAt) ? f.updatedAt : filePos;
    (f?.images || []).forEach((im, imgPos) => {
      if (im && im.dataUrl) candidates.push({ f, im, age, filePos, imgPos });
    });
  });
  candidates.sort((a, b) => (a.age - b.age) || (a.filePos - b.filePos) || (a.imgPos - b.imgPos));
  for (const c of candidates) {
    if (total <= budget) break;
    total -= dataUrlBytes(c.im.dataUrl);
    delete c.im.dataUrl;
    markEvicted(c.f, c.im.index);
  }
  return Math.max(0, total);
}

async function migrateLegacySnapshots() {
  const got = await storageGetLocal([SNAPSHOT_KEY, SNAPSHOT_INDEX_KEY]);
  const legacy = got[SNAPSHOT_KEY];
  const index = { ...(got[SNAPSHOT_INDEX_KEY] || {}) };
  if (!legacy || typeof legacy !== 'object') return { index, migrated: {} };
  const ids = Object.keys(legacy);
  const keys = ids.map((sid) => sessionSnapshotKey(sid));
  const existingGot = keys.length ? await storageGetLocal(keys) : {};
  const toSet = {};
  const migrated = {};
  const now = Date.now();
  for (const sid of ids) {
    const raw = legacy[sid];
    if (!raw || typeof raw !== 'object') continue;
    const key = sessionSnapshotKey(sid);
    if (existingGot[key]) {
      if (!index[sid]) index[sid] = { updatedAt: raw.updatedAt || 0, bytes: snapshotEntryBytes(existingGot[key]) };
      continue;
    }
    const entry = { updatedAt: raw.updatedAt || now, files: Array.isArray(raw.files) ? raw.files : [] };
    toSet[key] = entry;
    migrated[sid] = entry;
    index[sid] = { updatedAt: entry.updatedAt, bytes: snapshotEntryBytes(entry) };
  }
  if (Object.keys(toSet).length) await storageSetLocal(toSet);
  await storageRemoveLocal([SNAPSHOT_KEY]);
  return { index, migrated };
}

/** 对话贴图在中转快照里的伪文件名：read_image(file="chat-images", image=N) 取第 N 张。 */
export const CHAT_IMAGE_FILE = 'chat-images';

/**
 * 对话贴图 → 快照条目。序号一经分配就固定（第 N 张图永远对应 image N），只存压缩图：
 * 原图 base64 会几倍撞 4MB 预算，连带把别的会话的文档图挤掉。
 * 先过滤再编号：没有图源的占位项不占序号，否则线索写「1-2」而快照里实际是 1、3。
 * @param {Array} attachedImages
 * @param {number} [startIndex=1] 起始序号（续接已有快照时传入，保证跨消息不重排）
 * @returns {Array<{index:number, dataUrl:string}>}
 */
export function normalizeChatImageSnapshot(attachedImages, startIndex = 1) {
  const start = Number.isFinite(startIndex) && startIndex > 0 ? Math.floor(startIndex) : 1;
  return (Array.isArray(attachedImages) ? attachedImages : [])
    .map((im) => im?.compressedUrl || im?.dataUrl || im?.originalUrl || '')
    .filter((url) => !!url)
    .slice(0, VISION_CONSTANTS.MAX_CHAT_IMAGE_SNAPSHOT)
    .map((dataUrl, i) => ({ index: start + i, dataUrl }));
}

/**
 * 贴图文本线索：只随本条消息发出的图片，从第 2 次请求起就被 stripImagesFromContent 剥走。
 * 没有这行，模型既不知道图还存在，也不知道还能用 read_image 再读一次。
 * 必须报真实区间：快照是按会话累加的，第二条消息里的图可能从 3 开始。
 * @param {number} startOrCount 起始序号（只传一个数时按「张数」兼容旧签名）
 * @param {number} [count]
 */
export function buildChatImageHint(startOrCount, count) {
  const hasRange = Number.isFinite(count);
  const start = hasRange ? Math.max(1, Math.floor(Number(startOrCount) || 1)) : 1;
  const n = Math.max(0, Math.floor(Number(hasRange ? count : startOrCount) || 0));
  if (n <= 0) return '';
  const end = start + n - 1;
  return '\n' + t('docImages.chatImageHint', { start, end, count: n, file: CHAT_IMAGE_FILE });
}

/** 线索是给模型看的内部指令：历史回放 / 复制 / 编辑回填都要剥掉（中英两版都认）。 */
export function stripChatImageHint(text) {
  if (!text || typeof text !== 'string') return text;
  return text.replace(/\n?\[(?:对话图片|Chat images) \d+-\d+ \/ chat-images\][^\n]*/g, '');
}

/**
 * 发送前写入 session 级图片快照。
 * 超预算先淘汰最旧的其他会话；仅剩当前会话仍超时逐张淘汰最旧图片（保留占位与序号，
 * 供 read_image 区分「已清理」而非误报越界），最近一轮的图优先保留。
 * 同名文档不同内容会给新条目分配唯一别名（name#2…），避免旧消息里的 image=N 指到新文件。
 * @returns {Promise<{chatStart:number, chatCount:number, aliases?:Record<string,string>, fileAliases?:Map<object,string>}>}
 *   本条消息贴图的真实序号区间、被改名文档的原名→快照别名映射（仅存在冲突时返回），
 *   以及按文件对象映射的精确条目名（覆盖本轮所有带图文档，含未改名文件）
 */
async function saveDocImageSnapshotUnlocked(sessionId, attachedFiles, attachedImages = []) {
  const curKey = sessionSnapshotKey(sessionId);
  const got = await storageGetLocal([SNAPSHOT_KEY, SNAPSHOT_INDEX_KEY, curKey]);
  let index = got[SNAPSHOT_INDEX_KEY] || {};
  let sessionEntry = got[curKey] || null;
  if (got[SNAPSHOT_KEY]) {
    const mig = await migrateLegacySnapshots();
    index = mig.index;
    if (!sessionEntry && mig.migrated[sessionId]) sessionEntry = mig.migrated[sessionId];
  }
  const now = Date.now();
  const withImages = (attachedFiles || []).filter((f) => f.status === 'done' && (f.images || []).length > 0);
  // 对话贴图复用同一份中转快照：read_image 来源二按文件名查表，贴图挂一条伪文件即可，
  // 不给工具加第三个参数（file + image 既有契约原样生效）。
  // 序号必须跨消息单调递增：历史里每条消息的线索（[对话图片 3-4 / chat-images]）是永久的，
  // 若每次发送都从 1 重排并整份替换，旧线索就会指向新图 —— 模型「重看第 1 张」拿到的是别的图。
  const prevFiles = Array.isArray(sessionEntry?.files) ? sessionEntry.files : [];
  const prevChat = prevFiles.find((f) => f.name === CHAT_IMAGE_FILE);
  const prevChatImages = Array.isArray(prevChat?.images) ? prevChat.images : [];
  const prevChatEvicted = Array.isArray(prevChat?.evictedIndexes) ? prevChat.evictedIndexes.slice() : [];
  const nextIndex = prevChatImages.reduce((m, im) => Math.max(m, Number(im.index) || 0), 0) + 1;
  const chatImages = normalizeChatImageSnapshot(attachedImages, nextIndex);
  // 超上限丢最旧，但不重排留下的序号：重排等于篡改历史线索；被丢弃的序号记账供精确报错。
  const mergedChat = [...prevChatImages, ...chatImages];
  const chatCap = VISION_CONSTANTS.MAX_CHAT_IMAGE_SNAPSHOT;
  const droppedByCap = mergedChat.length > chatCap ? mergedChat.slice(0, mergedChat.length - chatCap) : [];
  const keptChat = mergedChat.length > chatCap ? mergedChat.slice(mergedChat.length - chatCap) : mergedChat;
  const chatEvicted = Array.from(new Set([...prevChatEvicted, ...droppedByCap.map((im) => im.index)])).slice(-200);
  const chatRange = chatImages.length > 0
    ? { chatStart: chatImages[0].index, chatCount: chatImages.length }
    : { chatStart: 0, chatCount: 0 };

  // 文档图同样跨消息累加：一条纯文本的追问不能把上一条消息里 [文档图片 …] 的线索指向空表。
  // 同名同内容（重贴同一份）复用条目与序号；同名不同内容保留旧条目，新条目用唯一别名，避免错位。
  const prevDocs = prevFiles.filter((f) => f && f.name !== CHAT_IMAGE_FILE && Array.isArray(f.images));
  const takenNames = new Set(prevDocs.map((f) => f.name));
  const aliases = {};
  const fileAliases = new Map();
  const sourceNameOf = (entry) => entry.sourceName || String(entry.name || '').replace(/#\d+$/, '');
  const roundDocs = [];
  for (const f of withImages) {
    const images = toSnapshotImages(f.images);
    const sig = fileContentSig(images);
    const same = [...prevDocs, ...roundDocs].find((d) => (
      sourceNameOf(d) === f.name && (d.contentSig ? d.contentSig === sig : legacyImagesMatch(d.images, images))
    ));
    if (same) {
      refreshEntryImages(same, images);
      same.updatedAt = now;
      if (!same.sourceName) same.sourceName = f.name;
      // 每个文件都写入精确映射（含复用原名条目），清单不再回退到可能被同轮别名覆盖的 aliases[原名]
      fileAliases.set(f, same.name);
      if (same.name !== f.name && !aliases[f.name]) aliases[f.name] = same.name;
      continue;
    }
    let name = f.name;
    if (takenNames.has(name)) {
      let n = 2;
      while (takenNames.has(`${f.name}#${n}`)) n += 1;
      name = `${f.name}#${n}`;
      aliases[f.name] = name;
    }
    fileAliases.set(f, name);
    takenNames.add(name);
    roundDocs.push({
      name,
      sourceName: f.name,
      imageSource: f.imageSource,
      updatedAt: now,
      contentSig: sig,
      images,
    });
  }
  const docFiles = [...prevDocs, ...roundDocs].slice(-VISION_CONSTANTS.MAX_SESSION_DOC_FILES);

  let newEntry = null;
  if (docFiles.length > 0 || keptChat.length > 0) {
    const snapshotFiles = docFiles;
    // 本轮没有新贴图也要留住之前的：否则上一条消息的线索会指向空表（重读直接失败）
    if (keptChat.length > 0) {
      const chatEntry = { name: CHAT_IMAGE_FILE, imageSource: 'local', updatedAt: now, images: keptChat };
      if (chatEvicted.length > 0) chatEntry.evictedIndexes = chatEvicted;
      snapshotFiles.push(chatEntry);
    }
    newEntry = { updatedAt: now, files: snapshotFiles };
  }

  const others = Object.entries(index)
    .filter(([sid]) => sid !== sessionId)
    .map(([sid, meta]) => ({ sid, updatedAt: Number(meta?.updatedAt) || 0, bytes: Number(meta?.bytes) || 0 }));
  let selfBytes = newEntry ? snapshotEntryBytes(newEntry) : 0;
  const sumOthers = () => others.reduce((s, o) => s + o.bytes, 0);
  while (newEntry && selfBytes + sumOthers() > VISION_CONSTANTS.SNAPSHOT_BUDGET && others.length > 0) {
    others.sort((a, b) => a.updatedAt - b.updatedAt);
    const oldest = others.shift();
    await storageRemoveLocal([sessionSnapshotKey(oldest.sid)]);
    delete index[oldest.sid];
  }
  if (newEntry && selfBytes > VISION_CONSTANTS.SNAPSHOT_BUDGET) {
    selfBytes = trimSessionEntryToBudget(newEntry, VISION_CONSTANTS.SNAPSHOT_BUDGET);
  }

  if (!newEntry) {
    delete index[sessionId];
    await storageRemoveLocal([curKey]);
    await storageSetLocal({ [SNAPSHOT_INDEX_KEY]: index });
  } else {
    index[sessionId] = { updatedAt: now, bytes: selfBytes };
    await storageSetLocal({ [curKey]: newEntry, [SNAPSHOT_INDEX_KEY]: index });
  }
  if (fileAliases.size === 0) return chatRange;
  return Object.keys(aliases).length > 0
    ? { ...chatRange, aliases, fileAliases }
    : { ...chatRange, fileAliases };
}

export function saveDocImageSnapshot(sessionId, attachedFiles, attachedImages = []) {
  return enqueueSnapshotWrite(() => saveDocImageSnapshotUnlocked(sessionId, attachedFiles, attachedImages));
}

export function removeDocImageSnapshot(sessionId) {
  return enqueueSnapshotWrite(async () => {
    const curKey = sessionSnapshotKey(sessionId);
    const got = await storageGetLocal([SNAPSHOT_KEY, SNAPSHOT_INDEX_KEY, curKey]);
    const index = { ...(got[SNAPSHOT_INDEX_KEY] || {}) };
    const touchedIndex = !!index[sessionId] || !!got[curKey];
    if (index[sessionId]) delete index[sessionId];
    if (touchedIndex) {
      await storageRemoveLocal([curKey]);
      await storageSetLocal({ [SNAPSHOT_INDEX_KEY]: index });
    }
    const legacy = got[SNAPSHOT_KEY];
    if (legacy && typeof legacy === 'object' && legacy[sessionId]) {
      const nextLegacy = { ...legacy };
      delete nextLegacy[sessionId];
      if (Object.keys(nextLegacy).length === 0) await storageRemoveLocal([SNAPSHOT_KEY]);
      else await storageSetLocal({ [SNAPSHOT_KEY]: nextLegacy });
    }
  });
}
