// libs-loader.js - 第三方库按需懒加载器
// 将 mermaid (3.2MB)、jspdf (357KB)、html2canvas (194KB) 从同步加载改为按需加载
// 首次调用时动态插入 <script>，后续调用直接返回缓存的 Promise
import { getResolvedTheme } from '../shared/theme.js';

let mermaidPromise = null;
let jspdfPromise = null;
let html2canvasPromise = null;

/** mermaid 初始化配置：主题随生效主题切换（dark→'dark'，否则→'default'） */
export function mermaidThemeConfig(resolved) {
  return {
    startOnLoad: false,
    theme: (resolved || getResolvedTheme()) === 'dark' ? 'dark' : 'default',
    securityLevel: 'loose',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  };
}

/**
 * 动态加载脚本（返回 Promise）
 * @param {string} src - 脚本路径
 * @returns {Promise<void>}
 */
function loadScript(src) {
  return new Promise((resolve, reject) => {
    // 如果已经加载过（如其他途径注入），直接 resolve
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Failed to load script: ${src}`));
    document.head.appendChild(script);
  });
}

/**
 * 按需加载 Mermaid 库并初始化
 * @returns {Promise<object>} mermaid 全局对象
 */
export function loadMermaid() {
  if (typeof window.mermaid !== 'undefined') {
    return Promise.resolve(window.mermaid);
  }
  if (!mermaidPromise) {
    mermaidPromise = loadScript('libs/mermaid.min.js').then(() => {
      if (typeof window.mermaid !== 'undefined') {
        window.mermaid.initialize(mermaidThemeConfig());
      }
      return window.mermaid;
    }).catch(err => {
      // 加载失败时清除缓存，允许重试
      mermaidPromise = null;
      throw err;
    });
  }
  return mermaidPromise;
}

/**
 * mermaid 在超长标签、中文或语法错误占位图等场景会给 <rect> 算出负的 width/height，
 * 浏览器会把 "A negative value is not valid" 记为扩展错误。
 * 渲染期间把负值钳为 0：不改变图结构，也不产生错误日志；结束后必定恢复原方法。
 * @param {() => Promise<any>|any} fn 渲染动作
 */
export async function withSvgSizeGuard(fn) {
  const proto = typeof window !== 'undefined' && window.Element && window.Element.prototype;
  if (!proto || typeof proto.setAttribute !== 'function') return fn();

  const original = proto.setAttribute;
  proto.setAttribute = function (name, value) {
    if ((name === 'width' || name === 'height')
      && typeof value === 'string' && value.trim().startsWith('-')) {
      return original.call(this, name, '0');
    }
    return original.call(this, name, value);
  };
  try {
    return await fn();
  } finally {
    proto.setAttribute = original;
  }
}

/**
 * 按需加载 jsPDF 库
 * @returns {Promise<Function>} jsPDF 构造函数
 */
export function loadJsPDF() {
  if (window.jspdf && window.jspdf.jsPDF) {
    return Promise.resolve(window.jspdf.jsPDF);
  }
  if (!jspdfPromise) {
    jspdfPromise = loadScript('libs/jspdf.min.js').then(() => {
      const jsPDF = window.jspdf && window.jspdf.jsPDF;
      if (!jsPDF) throw new Error('jsPDF not available after loading');
      return jsPDF;
    }).catch(err => {
      jspdfPromise = null;
      throw err;
    });
  }
  return jspdfPromise;
}

/**
 * 按需加载 html2canvas 库
 * @returns {Promise<Function>} html2canvas 函数
 */
export function loadHtml2Canvas() {
  if (window.html2canvas) {
    return Promise.resolve(window.html2canvas);
  }
  if (!html2canvasPromise) {
    html2canvasPromise = loadScript('libs/html2canvas.min.js').then(() => {
      if (!window.html2canvas) throw new Error('html2canvas not available after loading');
      return window.html2canvas;
    }).catch(err => {
      html2canvasPromise = null;
      throw err;
    });
  }
  return html2canvasPromise;
}

/**
 * 同时加载 jsPDF 和 html2canvas（导出 PDF 场景常一起使用）
 * @returns {Promise<{jsPDF: Function, html2canvas: Function}>}
 */
export async function loadPdfExportLibs() {
  const [jsPDF, html2canvas] = await Promise.all([loadJsPDF(), loadHtml2Canvas()]);
  return { jsPDF, html2canvas };
}
