// queue-attachment-store.js - 排队条目的"重"上下文（图片 / 文件）持久化
//
// 为什么单独存 IndexedDB，而不是跟条目一起放 chrome.storage.local：
//   1. 队列要求"状态转换同步立即落盘"，而 chrome.storage.local 是整对象覆盖写。
//      图片 base64 动辄数百 KB，排 20 条时每次入队/出队都要重写数 MB，面板会明显卡顿。
//   2. 附件体积不受控，混在队列状态里会让"崩溃只丢措辞不丢条目"的加固变得不可靠。
//
// 存储统一复用主库 ai-helper-db 的 queueAttachments store（v11 起）：
//   原先独立建库造成同一插件存在两个 IndexedDB，既冗余也让连接/版本管理变复杂；
//   合入主库后沿用 db.js 的升级与连接恢复逻辑，首次访问时把旧库数据迁移过来并删除旧库。
//
// 失败策略：任何异常都不向上抛。附件存不进去时由调用方退化为"本实例内存副本"，
// 并如实告知用户"面板重载后会丢失"，绝不假装成功。

import { withStore as withMainStore } from '../storage/db.js';

const STORE = 'queueAttachments';
/** 合并前的独立库（仅用于一次性迁移后删除） */
const LEGACY_DB_NAME = 'ai-helper-queue-attachments';
const LEGACY_STORE = 'attachments';

/** 单条附件的持久化上限；超过则拒绝落盘，由调用方降级为内存副本 */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

/** 测试注入的适配器（null = 使用真实 IndexedDB） */
let adapter = null;
/** 旧库迁移只做一次 */
let migrationPromise = null;

function withStore(mode, fn) {
  return withMainStore(STORE, mode, fn);
}

/** 打开旧库读取全部附件记录；ok=false 表示读取失败（此时不能删除旧库，避免丢数据） */
function readLegacyRecords() {
  return new Promise((resolve) => {
    let request;
    let created = false;
    let blocked = false;
    const fail = () => resolve({ ok: false, records: [] });
    try {
      request = indexedDB.open(LEGACY_DB_NAME);
    } catch {
      fail();
      return;
    }
    request.onupgradeneeded = () => {
      // 旧库原本不存在（打开时被新建）：没有任何记录可迁移
      created = true;
    };
    request.onsuccess = (event) => {
      const db = event.target.result;
      if (blocked) {
        try { db.close(); } catch { /* ignore */ }
        return;
      }
      if (created || !db.objectStoreNames.contains(LEGACY_STORE)) {
        try { db.close(); } catch { /* ignore */ }
        resolve({ ok: true, records: [] });
        return;
      }
      try {
        const tx = db.transaction(LEGACY_STORE, 'readonly');
        const req = tx.objectStore(LEGACY_STORE).getAll();
        let settled = false;
        const done = (result) => {
          if (settled) return;
          settled = true;
          try { db.close(); } catch { /* ignore */ }
          resolve(result);
        };
        req.onsuccess = () => done({ ok: true, records: req.result || [] });
        req.onerror = () => done({ ok: false, records: [] });
        tx.onabort = () => done({ ok: false, records: [] });
      } catch {
        try { db.close(); } catch { /* ignore */ }
        fail();
      }
    };
    request.onerror = () => fail();
    request.onblocked = () => {
      blocked = true;
      fail();
    };
  });
}

function deleteLegacyDB() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(LEGACY_DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * 把旧库附件迁入主库 queueAttachments，成功后删除旧库。
 * 迁移失败时保留旧库，下次启动重试（put 幂等，不会重复写入）。
 */
async function migrateLegacyDB() {
  if (typeof indexedDB === 'undefined') return;
  try {
    if (typeof indexedDB.databases === 'function') {
      const dbs = await indexedDB.databases();
      if (!dbs.some((d) => d && d.name === LEGACY_DB_NAME)) return;
    }
    const { ok, records } = await readLegacyRecords();
    if (!ok) return;
    const valid = records.filter((r) => r && r.id);
    if (valid.length > 0) {
      await withStore('readwrite', (store) => {
        for (const record of valid) store.put(record);
      });
    }
    await deleteLegacyDB();
  } catch { /* 迁移失败不阻断附件读写：旧库保留，下次启动再试 */ }
}

function ensureLegacyMigration() {
  if (!migrationPromise) migrationPromise = migrateLegacyDB();
  return migrationPromise;
}

/** 真实 IndexedDB 适配器（走主库统一连接） */
function idbAdapter() {
  return {
    async put(record) {
      await ensureLegacyMigration();
      await withStore('readwrite', (store) => { store.put(record); });
    },
    async get(id) {
      await ensureLegacyMigration();
      return withStore('readonly', (store, set) => {
        const req = store.get(id);
        req.onsuccess = () => set(req.result || null);
      });
    },
    async remove(id) {
      await ensureLegacyMigration();
      await withStore('readwrite', (store) => { store.delete(id); });
    },
    async removeBySession(sessionId) {
      await ensureLegacyMigration();
      await withStore('readwrite', (store) => {
        const req = store.index('sessionId').getAllKeys(sessionId);
        req.onsuccess = () => {
          for (const key of req.result || []) store.delete(key);
        };
      });
    },
    async allKeys() {
      await ensureLegacyMigration();
      return withStore('readonly', (store, set) => {
        const req = store.getAllKeys();
        req.onsuccess = () => set(req.result || []);
      });
    },
  };
}

function getAdapter() {
  return adapter || idbAdapter();
}

// ============================================================
// 轻量判断工具（不需要读库）
// ============================================================

/**
 * 粗略字节数（base64 为 ASCII，按字符数估算足够）。
 * 只用于"是否超过持久化上限"的判断，不追求精确。
 */
export function bytesOf(value) {
  if (value == null) return 0;
  if (typeof value === 'string') return value.length;
  if (typeof value === 'number' || typeof value === 'boolean') return 8;
  if (Array.isArray(value)) return value.reduce((sum, v) => sum + bytesOf(v), 0);
  if (typeof value === 'object') return Object.values(value).reduce((sum, v) => sum + bytesOf(v), 0);
  return 0;
}

/**
 * 生成 chip 上展示用的附件摘要（轻量、可随队列状态落盘）。
 * @param {Object} snapshot 完整的上下文快照
 */
export function summarizeAttachments(snapshot) {
  const images = (snapshot && snapshot.attachedImages) || [];
  const files = (snapshot && snapshot.attachedFiles) || [];
  if (!images.length && !files.length) return null;
  return {
    imageCount: images.length,
    fileCount: files.length,
    fileNames: files.map((f) => f.name).filter(Boolean).slice(0, 5),
  };
}

// ============================================================
// 读写
// ============================================================

/**
 * 保存条目的重附件。
 * @param {string} itemId 队列条目 id
 * @param {string} sessionId 所属会话
 * @param {{images?: Array, files?: Array}} heavy
 * @returns {Promise<{ok: boolean, reason?: string}>} 失败时调用方须降级为内存副本
 */
export async function saveAttachments(itemId, sessionId, { images = [], files = [] } = {}) {
  if (!itemId) return { ok: false, reason: 'missing_id' };
  if (!images.length && !files.length) return { ok: true, skipped: true };

  const size = bytesOf(images) + bytesOf(files);
  if (size > MAX_ATTACHMENT_BYTES) {
    return { ok: false, reason: 'too_large', size };
  }

  try {
    await getAdapter().put({
      id: itemId,
      sessionId: sessionId || null,
      size,
      images,
      files,
      updatedAt: Date.now(),
    });
    return { ok: true, size };
  } catch (err) {
    return { ok: false, reason: 'idb_error', message: err?.message || String(err) };
  }
}

/**
 * 取回条目的重附件。
 * @returns {Promise<{images: Array, files: Array}|null>} 不存在时返回 null
 */
export async function loadAttachments(itemId) {
  if (!itemId) return null;
  try {
    const record = await getAdapter().get(itemId);
    if (!record) return null;
    return { images: record.images || [], files: record.files || [] };
  } catch {
    return null;
  }
}

/** 删除单条附件（幂等，失败静默：清理不该影响主流程） */
export async function deleteAttachments(itemId) {
  if (!itemId) return false;
  try {
    await getAdapter().remove(itemId);
    return true;
  } catch {
    return false;
  }
}

/** 删除整个会话的附件（会话被删除 / 队列被清空） */
export async function deleteSessionAttachments(sessionId) {
  if (!sessionId) return false;
  try {
    await getAdapter().removeBySession(sessionId);
    return true;
  } catch {
    return false;
  }
}

/**
 * 清理孤儿记录：库里存在、但队列中已没有对应条目的附件。
 * 面板启动时调用一次，兜住"某些路径漏删"的情况（多占磁盘但不丢数据）。
 * @param {Iterable<string>} aliveIds 当前所有会话队列中的条目 id
 * @returns {Promise<number>} 清理条数
 */
export async function pruneOrphans(aliveIds) {
  const alive = aliveIds instanceof Set ? aliveIds : new Set(aliveIds || []);
  try {
    const keys = await getAdapter().allKeys();
    let removed = 0;
    for (const key of keys || []) {
      if (alive.has(key)) continue;
      await getAdapter().remove(key);
      removed += 1;
    }
    return removed;
  } catch {
    return 0;
  }
}

// ============================================================
// 测试钩子
// ============================================================

/** 注入内存适配器（测试用），传 null 恢复真实 IndexedDB */
export function __setAdapterForTest(next) {
  adapter = next || null;
}

export function __resetForTest() {
  adapter = null;
  migrationPromise = null;
}
