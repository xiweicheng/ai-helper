// side_panel/image-helpers.js - 图片辅助函数
// 从 index.js 拆分，包含图片预览、截图、裁剪等功能
import state from './state.js';
import { showToast, getCurrentActiveTabId } from './utils.js';
import { clearFiles } from './file-extract.js';
import { openImagePreview, compressAndAttachImage } from './chat-manager.js';
import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';

registerTranslations('zh', {
  imageHelper: {
    uploadToAgentTitle: '上传文件到Agent工作目录，大模型通过工具直接操作',
    uploadAndExtractTitle: '上传文件并提取文本内容（支持PDF/Word/Excel/文本等）',
    clickToEnlarge: '点击查看大图',
    removeImage: '移除图片',
    enableImageInputFirst: '请先开启图片输入功能',
    screenshotSuccess: '截图成功',
    screenshotFailed: '截图失败，请重试',
    noActiveTab: '无法获取当前标签页',
    cropFailed: '裁剪失败，请重试',
    regionScreenshotFailed: '区域截图失败，请确保页面已加载且未被浏览器限制',
    imageLoadFailed: '图片加载失败',
    screenshotProcessFailed: '截图处理失败，请重试',
  },
});
registerTranslations('en', {
  imageHelper: {
    uploadToAgentTitle: 'Upload files to Agent workspace; the model operates on them directly via tools',
    uploadAndExtractTitle: 'Upload files and extract text content (supports PDF/Word/Excel/text, etc.)',
    clickToEnlarge: 'Click to enlarge',
    removeImage: 'Remove image',
    enableImageInputFirst: 'Please enable image input first',
    screenshotSuccess: 'Screenshot captured',
    screenshotFailed: 'Screenshot failed, please retry',
    noActiveTab: 'Unable to get the current tab',
    cropFailed: 'Cropping failed, please retry',
    regionScreenshotFailed: 'Region screenshot failed. Make sure the page is loaded and not restricted by the browser.',
    imageLoadFailed: 'Image load failed',
    screenshotProcessFailed: 'Screenshot processing failed, please retry',
  },
});

/**
 * 更新图片预览区可见性
 */
export function updateImagePreviewVisibility() {
  const previewBar = document.getElementById('imagePreviewBar');
  const screenshotBtn = document.getElementById('screenshotBtn');
  // 预览区仅在有图片时显示
  if (previewBar) {
    previewBar.style.display = state.attachedImages.length > 0 ? '' : 'none';
  }
  if (screenshotBtn) {
    if (state.enableImageInput) {
      screenshotBtn.style.removeProperty('display');
    } else {
      screenshotBtn.style.display = 'none';
    }
  }
  // 根据右侧按钮可见情况，动态调整 textarea 的 padding-right
  updateTextareaPadding();

  // 如果关闭了图片功能，清空已附加的图片
  if (!state.enableImageInput) {
    state.attachedImages = [];
  }
  renderImagePreviews();
}

/**
 * 根据右侧按钮可见情况，动态调整 textarea 的 padding-right
 */
export function updateTextareaPadding() {
  const userInput = document.getElementById('userInput');
  if (!userInput) return;
  // 一体化容器改造：发送/截图/附件已移出输入框，无需再为内嵌按钮动态让位
  userInput.style.removeProperty('padding-right');
}

/**
 * 更新文件上传按钮可见性
 */
export function updateFileInputVisibility() {
  const fileAttachBtn = document.getElementById('fileAttachBtn');
  const fileInput = document.getElementById('fileInput');
  if (fileAttachBtn) {
    fileAttachBtn.style.display = state.enableFileInput ? '' : 'none';
  }
  // Agent 连接时放开所有文件格式，未连接时限制为浏览器可提取格式
  if (fileInput) {
    if (state.agentPlatform?.connected) {
      fileInput.accept = '*';
      fileAttachBtn && (fileAttachBtn.title = t('imageHelper.uploadToAgentTitle'));
    } else {
      fileInput.accept = '.pdf,.docx,.xlsx,.xls,.txt,.md,.json,.js,.jsx,.ts,.tsx,.html,.css,.scss,.less,.xml,.yaml,.yml,.py,.java,.c,.cpp,.h,.go,.rs,.rb,.php,.sql,.sh,.bash,.zsh,.cfg,.ini,.toml,.conf,.log,.csv,.tsv,.env,.vue,.svelte,.astro,.rtf';
      fileAttachBtn && (fileAttachBtn.title = t('imageHelper.uploadAndExtractTitle'));
    }
  }
  updateTextareaPadding();
  // 如果关闭了文件功能，清空已附加的文件
  if (!state.enableFileInput) {
    clearFiles();
  }
}

/**
 * 渲染图片预览缩略图
 */
export function renderImagePreviews() {
  // 附件变化通知入口层刷新发送按钮形态（生成中“发送”会变成“加入队列”）
  document.dispatchEvent(new CustomEvent('input-attachments-changed'));
  const previewBar = document.getElementById('imagePreviewBar');
  if (!previewBar) return;

  previewBar.innerHTML = '';

  if (state.attachedImages.length === 0) {
    previewBar.style.display = 'none';
    return;
  }
  previewBar.style.display = '';

  state.attachedImages.forEach((img, index) => {
    const wrapper = document.createElement('div');
    wrapper.className = 'image-preview-item';

    const thumb = document.createElement('img');
    thumb.src = img.dataUrl || img.compressedUrl || img.originalUrl;
    thumb.className = 'image-preview-thumb';
    thumb.title = t('imageHelper.clickToEnlarge');
    thumb.style.cursor = 'zoom-in';
    thumb.addEventListener('click', () => {
      openImagePreview(img.originalUrl || img.dataUrl || img.compressedUrl, thumb);
    });

    const removeBtn = document.createElement('button');
    removeBtn.className = 'image-preview-remove';
    removeBtn.innerHTML = '×';
    removeBtn.title = t('imageHelper.removeImage');
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.attachedImages.splice(index, 1);
      renderImagePreviews();
    });

    wrapper.appendChild(thumb);
    wrapper.appendChild(removeBtn);
    previewBar.appendChild(wrapper);
  });
}

/**
 * 全页面截图（仅产出图片 Blob，不落主输入框附件）
 * 供主会话与自定义问答浮层共用，调用方自行决定附加目标。
 * @returns {Promise<Blob>}
 */
export async function captureFullPageScreenshotBlob() {
  const response = await chrome.runtime.sendMessage({ type: 'CAPTURE_TAB' });
  if (!response?.dataUrl) throw new Error('CAPTURE_TAB failed');
  const res = await fetch(response.dataUrl);
  return res.blob();
}

/**
 * 全页面截图：截取整个可见标签页
 */
export async function captureFullPageScreenshot() {
  if (!state.enableImageInput) {
    showToast(t('imageHelper.enableImageInputFirst'));
    return;
  }
  try {
    const blob = await captureFullPageScreenshotBlob();
    compressAndAttachImage(blob);
    showToast(t('imageHelper.screenshotSuccess'));
  } catch (err) {
    logger.error('[SidePanel] full page screenshot failed:', err);
    showToast(t('imageHelper.screenshotFailed'));
  }
}

/**
 * 区域截图（仅产出裁剪后的图片 Blob）：先让用户在活跃标签页上拖拽选择区域，再截取并裁剪
 * 用户取消或选区过小时返回 null。供主会话与自定义问答浮层共用。
 * @returns {Promise<Blob|null>}
 */
export async function captureRegionScreenshotBlob() {
  const tabId = await getCurrentActiveTabId();
  if (!tabId) {
    const err = new Error('no active tab');
    err.code = 'NO_ACTIVE_TAB';
    throw err;
  }
  // 向 content script 发送消息，启动区域选择
  const rect = await chrome.tabs.sendMessage(tabId, { type: 'START_REGION_SELECTION' });
  if (!rect) return null; // 用户取消或区域太小

  logger.debug('[SidePanel] regionselectresult:', rect);

  // 先截取整个可见区域
  const capResponse = await chrome.runtime.sendMessage({ type: 'CAPTURE_TAB' });
  if (!capResponse?.dataUrl) throw new Error('CAPTURE_TAB failed');

  // 裁剪图片
  const croppedDataUrl = await cropImage(capResponse.dataUrl, rect);
  if (!croppedDataUrl) {
    const err = new Error('crop failed');
    err.code = 'CROP_FAILED';
    throw err;
  }

  // 转为 blob 返回
  const res = await fetch(croppedDataUrl);
  return res.blob();
}

/**
 * 区域截图：先让用户在活跃标签页上拖拽选择区域，再截取并裁剪
 */
export async function captureRegionScreenshot() {
  try {
    const blob = await captureRegionScreenshotBlob();
    if (!blob) return;
    compressAndAttachImage(blob);
  } catch (err) {
    if (err?.code === 'NO_ACTIVE_TAB') {
      showToast(t('imageHelper.noActiveTab'));
      return;
    }
    if (err?.code === 'CROP_FAILED') {
      showToast(t('imageHelper.cropFailed'));
      return;
    }
    if (err?.message === 'CAPTURE_TAB failed') {
      showToast(t('imageHelper.screenshotFailed'));
      return;
    }
    logger.error('[SidePanel] region screenshot failed:', err);
    showToast(t('imageHelper.regionScreenshotFailed'));
  }
}

/**
 * 使用 Canvas 裁剪图片
 * @param {string} dataUrl - 原始图片 data URL
 * @param {{x, y, width, height}} rect - 裁剪区域（视口坐标）
 * @returns {Promise<string>} 裁剪后的 data URL
 */
export function cropImage(dataUrl, rect) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      // 考虑 devicePixelRatio
      const dpr = window.devicePixelRatio || 1;
      const sx = rect.x * dpr;
      const sy = rect.y * dpr;
      const sw = rect.width * dpr;
      const sh = rect.height * dpr;

      canvas.width = sw;
      canvas.height = sh;

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error(t('imageHelper.imageLoadFailed')));
    img.src = dataUrl;
  });
}

/**
 * 处理页面快捷键截图结果
 */
export async function handlePageScreenshotResult(dataUrl, mode, rect) {
  if (!state.enableImageInput) {
    showToast(t('imageHelper.enableImageInputFirst'));
    return;
  }
  try {
    let finalDataUrl = dataUrl;
    if (mode === 'region' && rect) {
      finalDataUrl = await cropImage(dataUrl, rect);
    }
    const res = await fetch(finalDataUrl);
    const blob = await res.blob();
    compressAndAttachImage(blob);
    showToast(t('imageHelper.screenshotSuccess'));
  } catch (err) {
    logger.error('[SidePanel] pageshortcutscreenshotprocessing failed:', err);
    showToast(t('imageHelper.screenshotProcessFailed'));
  }
}
