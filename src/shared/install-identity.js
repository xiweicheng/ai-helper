// shared/install-identity.js - 插件安装级身份
//
// chrome.runtime.id 对所有安装同一份扩展的用户都相同，不能用来区分「这台机器上的这个插件」。
// 这里在首次使用时生成一个随机 identityId 并持久化到 chrome.storage.local：
//   - 代理端用它把开放 API 密钥、外部任务绑定到「具体安装」；
//   - 同一扩展 ID 的多台设备因此不会互相抢任务、也不会共用一个密钥。
// 该值只作为随请求上行的声明（X-AIH-Identity），不是凭证：真正的鉴权仍是配对 token。

const STORAGE_KEY = 'installIdentityId';
const IDENTITY_RE = /^[A-Za-z0-9_-]{6,64}$/;

let cached = null;

/** 生成 128bit 随机身份 id（id_ + 32 位十六进制） */
function generateIdentityId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return 'id_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * 读取（必要时生成并落盘）安装身份
 * @returns {Promise<string>}
 */
export async function getInstallIdentityId() {
  if (cached) return cached;
  try {
    const stored = (await chrome.storage.local.get(STORAGE_KEY))?.[STORAGE_KEY];
    if (typeof stored === 'string' && IDENTITY_RE.test(stored)) {
      cached = stored;
      return cached;
    }
  } catch { /* 存储不可用时继续生成，至少本次会话内一致 */ }

  const id = generateIdentityId();
  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: id });
    // 并发的首次初始化（SW 与设置页/侧边栏同时冷启动）可能各写一份：
    // 回读一次，以已落盘的值为准，避免同一安装出现两个身份、密钥与任务对不上
    const stored = (await chrome.storage.local.get(STORAGE_KEY))?.[STORAGE_KEY];
    if (typeof stored === 'string' && IDENTITY_RE.test(stored)) {
      cached = stored;
      return cached;
    }
  } catch { /* 落盘失败：本次会话仍可用，下次会重新生成 */ }
  cached = id;
  return cached;
}
