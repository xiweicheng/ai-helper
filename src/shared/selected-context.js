// selected-context.js - 多条「选中内容」的拼接/拆分辅助
//
// 对话输入区只维护一个 selectedContextText 字符串：多条选中内容用 Markdown 分隔线拼接。
// 发送时仍沿用 `[选中内容]\n...\n\n[用户问题]\n...` 的既有格式，模型可依分隔线区分多段。

export const SELECTED_CONTEXT_SEPARATOR = '\n\n---\n\n';

export function normalizeSelectedContextText(text) {
  return typeof text === 'string' ? text.trim() : '';
}

/** 把 selectedContextText 拆成多条选中内容 */
export function splitSelectedContextText(text) {
  const normalized = normalizeSelectedContextText(text);
  if (!normalized) return [];
  return normalized
    .split(SELECTED_CONTEXT_SEPARATOR)
    .map(part => part.trim())
    .filter(Boolean);
}

/** 追加一条选中内容（相同内容去重），返回拼接后的字符串 */
export function appendSelectedContextText(existing, incoming) {
  const entry = normalizeSelectedContextText(incoming);
  const entries = splitSelectedContextText(existing);
  if (entry && !entries.includes(entry)) entries.push(entry);
  return entries.join(SELECTED_CONTEXT_SEPARATOR);
}

/**
 * 生成提示条展示用的预览文本。
 * 单条沿用原有截断规则；多条时统计条数并分别缩短每条后拼接。
 * @returns {{ count: number, preview: string }}
 */
export function buildSelectedContextPreview(text, { entryLimit = 24 } = {}) {
  const entries = splitSelectedContextText(text);
  if (entries.length === 0) return { count: 0, preview: '' };
  if (entries.length === 1) {
    const only = entries[0];
    let preview;
    if (only.length > 100) {
      preview = only.substring(0, 100) + '...';
    } else if (only.length > 50) {
      preview = only.substring(0, 50) + '...';
    } else {
      preview = only;
    }
    return { count: 1, preview };
  }
  const preview = entries
    .map(entry => (entry.length > entryLimit ? entry.substring(0, entryLimit) + '...' : entry))
    .join(' / ');
  return { count: entries.length, preview };
}
