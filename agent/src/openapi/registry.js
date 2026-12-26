// agent/src/openapi/registry.js - 插件安装身份与开放 API 密钥
//
// 为什么需要「安装身份」而不是直接用扩展 ID：
// chrome.runtime.id 对所有安装同一份扩展的用户都是同一个值，无法区分设备/使用者。
// 插件端首次连上代理端时生成一个安装级随机 identityId（存 chrome.storage.local），
// 通过 X-AIH-Identity 头声明；密钥绑定 identityId，外部任务按 identityId 路由，
// 这样「同一扩展 ID 的多台设备」不会互相抢任务、也不会共用一个密钥。
//
// 老版本插件没有这个头：回落为 legacy_<extId 派生值>，保证升级期间不断档。

import { createHash, timingSafeEqual, randomBytes } from 'crypto';
import { encodeSecret, decodeSecret } from '../crypto-lite.js';
import { IDENTITY_FILE, KEY_FILE, readJson, updateJson } from './store.js';

const IDENTITY_RE = /^[A-Za-z0-9_-]{6,64}$/;

/**
 * 校验并规范化插件端上报的 identityId
 * @param {*} raw
 * @returns {string|null}
 */
export function normalizeIdentityId(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!IDENTITY_RE.test(value)) return null;
  return value;
}

/** 老插件的兜底身份：按扩展 ID 派生固定值（升级后会自然迁移到真实 identityId） */
export function legacyIdentityId(extensionId) {
  const digest = createHash('sha256').update(String(extensionId)).digest('hex').slice(0, 16);
  return `legacy_${digest}`;
}

function readIdentities() {
  const data = readJson(IDENTITY_FILE, {});
  return data && typeof data === 'object' ? data : {};
}

/**
 * 注册/刷新插件身份
 * @param {{identityId: string, extensionId: string, name?: string, legacy?: boolean}} input
 */
export async function registerIdentity({ identityId, extensionId, name, legacy = false }) {
  const id = normalizeIdentityId(identityId);
  if (!id) return null;
  const now = Date.now();
  await updateJson(IDENTITY_FILE, {}, (data) => {
    const prev = data[id] || {};
    data[id] = {
      identityId: id,
      extensionId: extensionId || prev.extensionId || null,
      name: name || prev.name || '',
      legacy: legacy || prev.legacy === true,
      createdAt: prev.createdAt || now,
      lastSeenAt: now,
    };
    return data;
  });
  return readIdentities()[id] || null;
}

/** 取身份 */
export function getIdentity(identityId) {
  const id = normalizeIdentityId(identityId);
  if (!id) return null;
  return readIdentities()[id] || null;
}

/** 列出全部身份（设置页/诊断用） */
export function listIdentities() {
  return Object.values(readIdentities());
}

/**
 * 解析请求所属身份：优先用插件上报的安装身份，缺失时回落 legacy 身份
 * 解析成功即刷新 lastSeenAt（幂等 upsert）。
 * @param {string} extensionId 配对 token 解出的扩展 ID
 * @param {string|undefined} headerValue X-AIH-Identity 头
 */
export async function resolveIdentityForRequest(extensionId, headerValue) {
  const declared = normalizeIdentityId(headerValue);
  if (declared) {
    return registerIdentity({ identityId: declared, extensionId });
  }
  const fallback = legacyIdentityId(extensionId);
  return registerIdentity({ identityId: fallback, extensionId, legacy: true });
}

// ==================== 密钥 ====================

function readKeys() {
  const data = readJson(KEY_FILE, {});
  return data && typeof data === 'object' ? data : {};
}

function publicKeyView(key) {
  return {
    id: key.id,
    name: key.name || '',
    identityId: key.identityId,
    // 只给前缀 + 尾部，方便用户辨认是哪一把，又不泄露完整密钥
    masked: `${key.prefix || ''}…${key.tail || ''}`,
    prefix: key.prefix || '',
    createdAt: key.createdAt || 0,
    lastUsedAt: key.lastUsedAt || null,
    expiresAt: key.expiresAt || null,
    revokedAt: key.revokedAt || null,
    status: key.revokedAt ? 'revoked' : 'active',
  };
}

/**
 * 创建密钥并绑定到指定身份
 * @param {{identityId: string, name?: string, expiresInDays?: number|null}} input
 * @returns {Promise<{key: object, token: string}|null>}
 */
export async function createKey({ identityId, name, expiresInDays }) {
  const identity = getIdentity(identityId);
  if (!identity) return null;

  // kid 里不出现下划线：token 靠 '_' 拆分，kid 混入下划线会让解析歧义
  const kid = `k${Date.now().toString(36)}${randomBytes(6).toString('hex')}`;
  const secret = randomBytes(24).toString('hex');
  const token = `aih_live_${kid}_${secret}`;
  const now = Date.now();
  const days = Number(expiresInDays);
  const key = {
    id: kid,
    identityId: identity.identityId,
    name: typeof name === 'string' ? name.trim().slice(0, 60) : '',
    // 与 pairings.json 同策略：落盘混淆，内存/比较时解码
    secret: encodeSecret(secret),
    // HMAC 回调签名需要原始密钥：这里保存 decodeSecret 可还原的密文即可
    prefix: `aih_live_${kid.slice(0, 6)}`,
    tail: secret.slice(-4),
    createdAt: now,
    lastUsedAt: null,
    expiresAt: Number.isFinite(days) && days > 0 ? now + days * 24 * 60 * 60 * 1000 : null,
    revokedAt: null,
  };

  await updateJson(KEY_FILE, {}, (data) => {
    data[kid] = key;
    return data;
  });
  return { key: publicKeyView(key), token };
}

/** 列出某身份下的密钥（不含明文） */
export function listKeys(identityId) {
  const id = normalizeIdentityId(identityId);
  return Object.values(readKeys())
    .filter((k) => k.identityId === id)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map(publicKeyView);
}

/**
 * 按 id 取密钥名称：任务只存 apiKeyId，展示时据此还原「是哪个密钥提交的」。
 * 密钥不支持改名，撤销后名称仍保留，因此历史任务也能一直解析出名称。
 * @param {string} keyId
 * @returns {string} 密钥不存在时返回空串；有密钥但没填名称时用前缀兜底
 */
export function getKeyName(keyId) {
  if (typeof keyId !== 'string' || !keyId) return '';
  const key = readKeys()[keyId];
  if (!key) return '';
  const name = typeof key.name === 'string' ? key.name.trim() : '';
  return name || key.prefix || '';
}

/**
 * 撤销密钥（只能撤销自己身份下的）
 * @returns {Promise<boolean>}
 */
export async function revokeKey(identityId, keyId) {
  const id = normalizeIdentityId(identityId);
  if (!id) return false;
  let ok = false;
  await updateJson(KEY_FILE, {}, (data) => {
    const key = data[keyId];
    if (!key || key.identityId !== id) return undefined; // 不写盘
    if (!key.revokedAt) key.revokedAt = Date.now();
    ok = true;
    return data;
  });
  return ok;
}

/**
 * 校验 Authorization: Bearer <token>
 * @param {string} token 形如 aih_live_<kid>_<secret>
 * @returns {{ok: true, key: object, secret: string} | {ok: false, code: string}}
 */
export function verifyApiKey(token) {
  if (typeof token !== 'string' || !token.startsWith('aih_live_')) {
    return { ok: false, code: 'invalid_api_key' };
  }
  const parts = token.split('_');
  // ['aih', 'live', kid, secret]
  if (parts.length !== 4) return { ok: false, code: 'invalid_api_key' };
  const kid = parts[2];
  const given = parts[3];
  const key = readKeys()[kid];
  if (!key) return { ok: false, code: 'invalid_api_key' };
  if (key.revokedAt) return { ok: false, code: 'key_revoked' };
  if (key.expiresAt && Date.now() > key.expiresAt) return { ok: false, code: 'key_expired' };

  const expected = decodeSecret(key.secret) || '';
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, code: 'invalid_api_key' };
  }
  // 命中后刷新 lastUsedAt（异步写盘，不阻塞鉴权路径）
  updateJson(KEY_FILE, {}, (data) => {
    if (data[kid]) data[kid].lastUsedAt = Date.now();
    return data;
  }).catch(() => {});
  return { ok: true, key, secret: expected };
}

/** 取密钥原始 secret（回调 HMAC 用） */
export function getKeySecret(keyId) {
  const key = readKeys()[keyId];
  if (!key) return null;
  return decodeSecret(key.secret) || null;
}
