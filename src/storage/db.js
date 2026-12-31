import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';

// storage/db.js - IndexedDB 封装层
// 提供 Promise 化的 IndexedDB 操作，支持 side panel 和 service worker 共享访问

registerTranslations('zh', {
  db: {
    sessionLabel: '会话 {id}',
    archivedLabel: '[归档] {label}',
  },
});

registerTranslations('en', {
  db: {
    sessionLabel: 'Session {id}',
    archivedLabel: '[Archived] {label}',
  },
});

const DB_NAME = 'ai-helper-db';
// v8：新增 sessionIndex（会话摘要），会话列表只读摘要，不再随「全部会话的消息总量」线性变慢
// v9：新增 customQaSessions / customQaIndex（划词自定义问答留存），列表只读摘要
// v10：摘要补「最近一次用户提问」字段，会话列表无需回读历史即可展示最近话题
// v11：新增 queueAttachments（排队附件），合并原先独立建的 ai-helper-queue-attachments 库
const DB_VERSION = 11;

// ReAct Checkpoint TTL：7 天
export const REACT_CHECKPOINT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// chrome.storage.local 中 checkpoint 的 key 前缀（后备存储）
// 当 IndexedDB 的 reactCheckpoints store 不可用时，使用 chrome.storage.local 作为可靠后备
const CHECKPOINT_KEY_PREFIX = 'react_checkpoint_';

/** 会话列表副标题的「最近提问」最大长度（与标题同量级，只用于识别会话） */
const LAST_QUESTION_MAX_CHARS = 60;

/**
 * 纯图片/纯文件提问没有文字可展示：按微信的惯例用中括号占位，
 * 避免这类会话在列表里只剩标题、认不出最近发的是什么。
 */
function buildAttachmentPlaceholder(msg) {
  const labels = [];
  if (Array.isArray(msg?.content)) {
    for (const part of msg.content) {
      if (part && (part.type === 'image_url' || part.type === 'image')) labels.push('[图片]');
    }
  }
  for (const bubble of (Array.isArray(msg?.contextBubbles) ? msg.contextBubbles : [])) {
    if (bubble && bubble.type === 'file') labels.push('[文件]');
  }
  return labels.join(' ');
}

/**
 * 从消息历史里取最近一次用户提问（纯文本、压平换行、截断）。
 * 带图提问时 content 是多模态 parts 数组，必须抽文本，否则会把 base64 当正文。
 */
function extractLastUserMessage(history) {
  if (!Array.isArray(history)) return '';
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const msg = history[i];
    if (!msg || msg.role !== 'user') continue;
    let text = msg.content;
    if (Array.isArray(text)) {
      text = text.filter(part => part && part.type === 'text').map(part => part.text || '').join('');
    } else if (typeof text === 'string' && text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) {
          text = parsed.filter(part => part && part.type === 'text').map(part => part.text || '').join('');
        }
      } catch { /* 按普通文本处理 */ }
    }
    const flat = (typeof text === 'string' ? text : '').replace(/\s+/g, ' ').trim();
    if (flat) return flat.substring(0, LAST_QUESTION_MAX_CHARS);
    const placeholder = buildAttachmentPlaceholder(msg);
    if (placeholder) return placeholder.substring(0, LAST_QUESTION_MAX_CHARS);
  }
  return '';
}

/**
 * 会话摘要：整条记录去掉 messageHistory，其余字段原样保留。
 * 只丢最占体积的那个数组——列表渲染、启动恢复用到的标量字段（标题/order/agentId/
 * 工作目录绑定/model 等）全部保留，将来新增标量字段也不会漏。
 * 老记录没有 lastUserMessage 时在这里补算一次（一次 O(消息数) 的反向扫描），
 * 之后由保存流程维护，列表始终不用读历史。
 */
export function buildSessionSummary(session) {
  if (!session || !session.id) return null;
  const { messageHistory, ...rest } = session;
  const summary = {
    ...rest,
    messageCount: Array.isArray(messageHistory) ? messageHistory.length : 0,
  };
  if (summary.lastUserMessage === undefined) {
    const lastUserMessage = extractLastUserMessage(messageHistory);
    if (lastUserMessage) summary.lastUserMessage = lastUserMessage;
  }
  return summary;
}

/**
 * 只回写摘要字段（不整条重写会话正文，避免覆盖并发追加的消息）
 */
function patchSessionSummary(id, patch) {
  return withStore('sessionIndex', 'readwrite', (store, resolve) => {
    const request = store.get(id);
    request.onsuccess = () => {
      const current = request.result;
      // 只补缺失字段：自愈读正文期间其它上下文可能已写入更新的摘要，不能覆盖回去
      if (!current || current.lastUserMessage !== undefined) {
        resolve(false);
        return;
      }
      store.put({ ...current, ...patch });
      resolve(true);
    };
    request.onerror = () => resolve(false);
  });
}

/**
 * 自愈：给缺「最近提问」的摘要补算字段（升级回填未覆盖到的场景）。
 * 逐条读该会话正文、只回写摘要；没有任何缺口时不产生额外读写。
 * @param {Array} summaries - 已在内存里的会话摘要列表
 * @returns {Promise<number>} 修复条数
 */
export async function repairSessionSummariesLastQuestion(summaries) {
  const missing = (Array.isArray(summaries) ? summaries : [])
    .filter((s) => s && s.id && s.lastUserMessage === undefined && (s.messageCount || 0) > 0);
  let repaired = 0;
  for (const summary of missing) {
    try {
      const full = await getSession(summary.id);
      if (!full) continue;
      const lastUserMessage = extractLastUserMessage(full.messageHistory);
      if (!lastUserMessage) continue;
      if (await patchSessionSummary(summary.id, { lastUserMessage })) repaired += 1;
    } catch { /* 单条失败不影响其它 */ }
  }
  return repaired;
}

/**
 * 获取数据库连接（单例）
 * @returns {Promise<IDBDatabase>}
 */
function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      // 活跃会话存储（keyPath: id）
      if (!db.objectStoreNames.contains('sessions')) {
        const sessionsStore = db.createObjectStore('sessions', { keyPath: 'id' });
        sessionsStore.createIndex('updatedAt', 'updatedAt', { unique: false });
      }

      // 活跃会话 ID（单条记录，keyPath: key）
      if (!db.objectStoreNames.contains('activeSession')) {
        db.createObjectStore('activeSession', { keyPath: 'key' });
      }

      // 归档会话存储（keyPath: id）
      if (!db.objectStoreNames.contains('archivedSessions')) {
        const archiveStore = db.createObjectStore('archivedSessions', { keyPath: 'id' });
        archiveStore.createIndex('createdAt', 'createdAt', { unique: false });
      }

      // UI 原型存储（keyPath: id）
      if (!db.objectStoreNames.contains('uiPrototypes')) {
        const prototypeStore = db.createObjectStore('uiPrototypes', { keyPath: 'id' });
        prototypeStore.createIndex('createdAt', 'createdAt', { unique: false });
        prototypeStore.createIndex('sessionId', 'sessionId', { unique: false });
      }

      // Token 使用统计存储（keyPath: id）
      if (!db.objectStoreNames.contains('tokenStats')) {
        const tokenStatsStore = db.createObjectStore('tokenStats', { keyPath: 'id' });
        tokenStatsStore.createIndex('sessionId', 'sessionId', { unique: false });
        tokenStatsStore.createIndex('timestamp', 'timestamp', { unique: false });
      }

      // ReAct Checkpoint 存储（keyPath: sessionId）—— 用于任务中断后续接
      if (!db.objectStoreNames.contains('reactCheckpoints')) {
        const checkpointStore = db.createObjectStore('reactCheckpoints', { keyPath: 'sessionId' });
        checkpointStore.createIndex('updatedAt', 'updatedAt', { unique: false });
      }

      // 消息收藏存储（keyPath: id）
      if (!db.objectStoreNames.contains('bookmarks')) {
        const bookmarksStore = db.createObjectStore('bookmarks', { keyPath: 'id' });
        bookmarksStore.createIndex('sessionId', 'sessionId', { unique: false });
        bookmarksStore.createIndex('createdAt', 'createdAt', { unique: false });
      }

      // 定时任务存储（keyPath: id）
      if (!db.objectStoreNames.contains('scheduledTasks')) {
        const tasksStore = db.createObjectStore('scheduledTasks', { keyPath: 'id' });
        tasksStore.createIndex('nextRunAt', 'nextRunAt', { unique: false });
        tasksStore.createIndex('enabled', 'enabled', { unique: false });
      }

      // 待办事项存储（keyPath: id）—— 侧边栏待办面板，全局一份
      if (!db.objectStoreNames.contains('todos')) {
        const todosStore = db.createObjectStore('todos', { keyPath: 'id' });
        todosStore.createIndex('status', 'status', { unique: false });
        todosStore.createIndex('createdAt', 'createdAt', { unique: false });
      }

      // 会话摘要（keyPath: id）—— 列表页只读这里，避免把全部会话的消息历史都反序列化一遍。
      // 与 sessions 用同一个事务双写，摘要永远和正文同源，不会各自漂移。
      if (!db.objectStoreNames.contains('sessionIndex')) {
        db.createObjectStore('sessionIndex', { keyPath: 'id' });
      }

      // 排队条目的重附件（keyPath: id）—— 原独立库 ai-helper-queue-attachments 已合入主库
      if (!db.objectStoreNames.contains('queueAttachments')) {
        const queueAttachmentsStore = db.createObjectStore('queueAttachments', { keyPath: 'id' });
        queueAttachmentsStore.createIndex('sessionId', 'sessionId', { unique: false });
      }

      // 自定义问答留存（keyPath: id）—— 划词浮层关闭后仍可找回并继续问答
      if (!db.objectStoreNames.contains('customQaSessions')) {
        const customQaStore = db.createObjectStore('customQaSessions', { keyPath: 'id' });
        customQaStore.createIndex('parentSessionId', 'parentSessionId', { unique: false });
        customQaStore.createIndex('updatedAt', 'updatedAt', { unique: false });
      }

      // 自定义问答摘要（keyPath: id）—— 收纳箱列表只读摘要，不反序列化全部问答正文
      if (!db.objectStoreNames.contains('customQaIndex')) {
        db.createObjectStore('customQaIndex', { keyPath: 'id' });
      }

      // 老库一次性回填：用游标逐条投影，绝不 store.getAll() 一次性把历史读进内存。
      // v10 起摘要额外带「最近一次用户提问」，因此 <v10 的库都走一次回填；
      // 之后摘要由双写维护。
      if (event.oldVersion < 10) {
        const tx = event.target.transaction;
        const indexStore = tx.objectStore('sessionIndex');
        tx.objectStore('sessions').openCursor().onsuccess = (e) => {
          const cursor = e.target.result;
          if (!cursor) return;
          const summary = buildSessionSummary(cursor.value);
          if (summary) indexStore.put(summary);
          cursor.continue();
        };
      }
    };

    request.onsuccess = (event) => {
      const db = event.target.result;

      // 关键：当其他连接（如 side_panel 持有的旧连接）触发版本变更时，
      // 主动关闭当前连接，避免阻塞 DB 升级。
      // 没有此处理会导致 SW 升级 DB 时被旧连接阻塞，reactCheckpoints store 无法创建，
      // 表现为 checkpoint 写入静默失败 → 恢复时"未找到 checkpoint"。
      db.onversionchange = (event) => {
        logger.debug('[IDB] detected versionchange event,maindynamicclosecurrent connection as allows upgrade');
        try { event.target.close(); } catch (e) {}
        // 重置单例缓存，下次 getDB() 会重新打开
        dbPromise = null;
      };

      resolve(db);
    };

    request.onerror = (event) => {
      logger.error('[IDB] opendatabase failed:', event.target.error);
      reject(event.target.error);
    };

    // 处理被阻塞的升级（其他连接持有旧版本时触发）
    request.onblocked = () => {
      logger.warn('[IDB] databaseupgrade blocked (other connections notclose),waitingretry...');
      // 不直接 reject，让调用方稍后重试 getDB() 时自然获得新连接
    };
  });
}

let dbPromise = null;

/**
 * 重置数据库连接缓存（用于 Service Worker 重启后恢复）
 */
function resetDBConnection() {
  if (dbPromise) {
    dbPromise = null;
    logger.debug('[IDB] databaseconnectionreset');
  }
}

/**
 * 获取数据库实例（缓存单例）
 */
export function getDB() {
  if (!dbPromise) {
    dbPromise = openDB();
  }
  return dbPromise;
}

/**
 * 通用事务包装器（带连接恢复重试）
 * @param {string} storeName - objectStore 名称
 * @param {'readonly'|'readwrite'} mode
 * @param {function(IDBObjectStore, function): void} callback
 * @param {boolean} [isRetry=false] - 是否为重试调用（内部使用）
 * @returns {Promise<any>}
 */
export function withStore(storeName, mode, callback, isRetry = false) {
  return getDB().then((db) => {
    return new Promise((resolve, reject) => {
      let resolvedValue = null;
      let settled = false;

      // 检查 store 是否存在；不存在时强制重置连接并重试（触发 DB 升级创建缺失的 store）
      // 这是 "reactCheckpoints store 不存在导致 checkpoint 静默失败" 的根因修复
      if (!db.objectStoreNames.contains(storeName)) {
        logger.error(`[IDB] store "${storeName}" not found!current DB version: ${db.version}, store  column table: [${Array.from(db.objectStoreNames).join(', ')}]`);
        if (!isRetry) {
          settled = true;
          // 强制重置连接，下次 getDB() 会重新打开并触发 onupgradeneeded（如果版本有变化）
          // 但如果 DB 已经是最新版本但 store 仍然缺失（连接陈旧），需要先关闭再重开
          try { db.close(); } catch (e) {}
          resetDBConnection();
          // 延迟重试，给 DB 重开一点时间
          setTimeout(() => {
            withStore(storeName, mode, callback, true)
              .then(resolve)
              .catch(reject);
          }, 50);
          return;
        } else {
          settled = true;
          reject(new Error(`Store "${storeName}" does not exist in database (version ${db.version})`));
          return;
        }
      }

      let tx;
      try {
        tx = db.transaction(storeName, mode);
      } catch (e) {
        // transaction() 可能抛出同步异常（如连接已关闭）
        logger.error(`[IDB] create transaction failed (${storeName}):`, e.message);
        if (!isRetry) {
          settled = true;
          resetDBConnection();
          setTimeout(() => {
            withStore(storeName, mode, callback, true)
              .then(resolve)
              .catch(reject);
          }, 50);
          return;
        } else {
          settled = true;
          reject(e);
          return;
        }
      }
      const store = tx.objectStore(storeName);

      // 回调中的 resolve 仅保存结果，实际 resolve 在 tx.oncomplete 中执行
      // 确保事务已提交后再返回，防止调用方读取到未持久化的数据
      callback(store, (result) => {
        resolvedValue = result;
      });

      tx.oncomplete = () => {
        if (!settled) {
          settled = true;
          resolve(resolvedValue);
        }
      };

      tx.onerror = (event) => {
        if (settled) return;
        settled = true;
        const err = event.target.error || new Error(`Transaction error on ${storeName}`);
        logger.error(`[IDB] transaction error (${storeName}):`, err);

        if (!isRetry) {
          // Service Worker 重启后连接可能已关闭，重置并重试一次
          resetDBConnection();
          withStore(storeName, mode, callback, true)
            .then(resolve)
            .catch(reject);
        } else {
          reject(err);
        }
      };

      tx.onabort = () => {
        if (settled) return;
        settled = true;

        if (!isRetry) {
          resetDBConnection();
          withStore(storeName, mode, callback, true)
            .then(resolve)
            .catch(reject);
        } else {
          reject(new Error(`Transaction aborted on ${storeName}`));
        }
      };
    });
  });
}

// ==================== Sessions CRUD ====================

/**
 * 获取所有活跃会话
 */
export function getAllSessions() {
  return withStore('sessions', 'readonly', (store, resolve) => {
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => resolve([]);
  });
}

/**
 * 获取所有会话摘要（不含 messageHistory）。
 * 列表页用它：读库成本只跟「会话条数」有关，跟历史消息总量无关。
 */
export function getAllSessionSummaries() {
  return withStore('sessionIndex', 'readonly', (store, resolve) => {
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result || []);
    // 返回 null 表示「摘要不可用」，由调用方回退到全量读：
    // 绝不能返回空数组——那会让用户看到空会话列表
    request.onerror = () => resolve(null);
  });
}

/**
 * 在同一个事务里同时写 sessions 与 sessionIndex —— 原子性保证摘要不会跟正文分叉。
 * 连接/事务异常时重置连接重试一次（与 withStore 的处理保持一致）。
 */
function withSessionWrite(mutator, isRetry = false) {
  return getDB().then((db) => {
    let tx;
    try {
      tx = db.transaction(['sessions', 'sessionIndex'], 'readwrite');
    } catch (e) {
      logger.error('[IDB] create session transaction failed:', e.message);
      if (isRetry) return false;
      resetDBConnection();
      return new Promise((resolve) => setTimeout(() => resolve(withSessionWrite(mutator, true)), 50));
    }
    try {
      const pending = mutator(tx.objectStore('sessions'), tx.objectStore('sessionIndex'));
      if (pending && typeof pending.then === 'function') {
        pending.catch((e) => {
          logger.error('[IDB] async session write failed:', e.message);
          try { tx.abort(); } catch (e2) {}
        });
      }
    } catch (e) {
      logger.error('[IDB] write session stores failed:', e.message);
      // 已排队但未提交的写请求必须作废：不作废会出现「正文写成功、摘要没写」的分叉，
      // 列表里就会显示陈旧的标题/条数。abort 后再返回，保证两个 store 同生共死。
      try { tx.abort(); } catch (e2) {}
      return false;
    }
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };
      // onerror 之后还会跟一个 onabort，只有一个能生效
      const retryOrFail = () => {
        if (settled) return;
        if (isRetry) return finish(false);
        settled = true;
        // 连接可能已被 Service Worker 重启关闭：与 withStore 一致，重置后重试一次
        resetDBConnection();
        withSessionWrite(mutator, true).then(resolve, () => resolve(false));
      };
      tx.oncomplete = () => finish(true);
      tx.onerror = retryOrFail;
      // abort 也要收口，否则调用方永远等不到结果
      tx.onabort = retryOrFail;
    });
  });
}

/**
 * 获取单个会话
 */
export function getSession(id) {
  return withStore('sessions', 'readonly', (store, resolve) => {
    const request = store.get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => resolve(null);
  });
}

/**
 * 从会话的 messageHistory 中直接删除指定消息（不依赖 saveCurrentSession 的完整保存流程）
 * @param {string} sessionId
 * @param {string} messageId
 * @returns {Promise<boolean>}
 */
export async function deleteMessageFromSession(sessionId, messageId) {
  if (!sessionId || !messageId) return false;
  try {
    const session = await getSession(sessionId);
    if (!session || !session.messageHistory) return false;

    const idx = session.messageHistory.findIndex(
      msg => (msg.messageId || msg.id) === messageId
    );
    if (idx === -1) return false;

    session.messageHistory.splice(idx, 1);
    return await putSession(session);
  } catch (e) {
    logger.error('[DB] deleteMessageFromSession failed:', e);
    return false;
  }
}

/**
 * 在单个 readwrite 事务中读取、修改并写回会话，避免跨上下文读改写互相覆盖。
 * mutator 必须同步返回要写入的会话；返回 null 表示无需写入。
 */
export function updateSession(id, mutator) {
  if (!id) return Promise.resolve(false);
  let found = false;
  return withSessionWrite((sessions, index) => {
    found = false;
    return new Promise((resolve, reject) => {
      const request = sessions.get(id);
      request.onerror = () => reject(request.error || new Error(`Failed to read session ${id}`));
      request.onsuccess = () => {
        try {
          const current = request.result;
          if (!current) {
            resolve();
            return;
          }
          found = true;
          const updated = mutator(current);
          if (updated) {
            sessions.put(updated);
            const summary = buildSessionSummary(updated);
            if (summary) index.put(summary);
          }
          resolve();
        } catch (e) {
          reject(e);
        }
      };
    });
  }).then((ok) => Boolean(ok && found));
}

/**
 * 保存/更新会话（put = insert or update）
 */
export function putSession(session) {
  return withSessionWrite((sessions, index) => {
    sessions.put(session);
    const summary = buildSessionSummary(session);
    if (summary) index.put(summary);
  });
}

/**
 * 删除会话
 */
export function deleteSession(id) {
  return withSessionWrite((sessions, index) => {
    sessions.delete(id);
    // 摘要必须同事务删掉：漏删会让列表里出现一条点不开的幽灵会话
    index.delete(id);
  });
}

/**
 * 批量保存/更新多个会话
 */
export function putSessions(sessionsList) {
  return withSessionWrite((sessions, index) => {
    sessionsList.forEach((s) => {
      sessions.put(s);
      const summary = buildSessionSummary(s);
      if (summary) index.put(summary);
    });
  });
}

// ==================== Active Session ID ====================

/**
 * 获取当前活跃会话 ID
 */
export function getActiveSessionId() {
  return withStore('activeSession', 'readonly', (store, resolve) => {
    const request = store.get('active');
    request.onsuccess = () => resolve(request.result?.sessionId || null);
    request.onerror = () => resolve(null);
  });
}

/**
 * 设置当前活跃会话 ID
 */
export function setActiveSessionId(sessionId) {
  return withStore('activeSession', 'readwrite', (store, resolve) => {
    const request = store.put({ key: 'active', sessionId });
    request.onsuccess = () => resolve(true);
    request.onerror = () => resolve(false);
  });
}

// ==================== Archived Sessions CRUD ====================

/**
 * 获取所有归档会话
 */
export function getAllArchivedSessions() {
  return withStore('archivedSessions', 'readonly', (store, resolve) => {
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => resolve([]);
  });
}

/**
 * 保存归档会话
 */
export function putArchivedSession(session) {
  return withStore('archivedSessions', 'readwrite', (store, resolve) => {
    const request = store.put(session);
    request.onsuccess = () => resolve(true);
    request.onerror = () => resolve(false);
  });
}

/**
 * 删除归档会话
 */
export function deleteArchivedSession(id) {
  return withStore('archivedSessions', 'readwrite', (store, resolve) => {
    const request = store.delete(id);
    request.onsuccess = () => resolve(true);
    request.onerror = () => resolve(false);
  });
}

/**
 * 清空并批量写入归档会话（用于截断超出 20 条的场景）
 */
export function replaceArchivedSessions(sessions) {
  return getDB().then((db) => {
    return new Promise((resolve) => {
      const tx = db.transaction('archivedSessions', 'readwrite');
      const store = tx.objectStore('archivedSessions');

      // 清空
      const clearReq = store.clear();
      clearReq.onsuccess = () => {
        // 批量写入
        sessions.forEach((s) => store.put(s));
      };
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  });
}

// ==================== UI Prototypes CRUD ====================

/**
 * 保存 UI 原型
 */
export function saveUiPrototype(prototype) {
  const now = Date.now();
  const data = {
    ...prototype,
    createdAt: prototype.createdAt || now,
    updatedAt: now
  };
  return withStore('uiPrototypes', 'readwrite', (store, resolve) => {
    const request = store.put(data);
    request.onsuccess = () => resolve(data);
    request.onerror = () => resolve(null);
  });
}

/**
 * 获取单个 UI 原型
 */
export function getUiPrototype(id) {
  return withStore('uiPrototypes', 'readonly', (store, resolve) => {
    const request = store.get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => resolve(null);
  });
}

/**
 * 获取所有 UI 原型（按创建时间倒序）
 */
export function listUiPrototypes(sessionId = null) {
  return withStore('uiPrototypes', 'readonly', (store, resolve) => {
    const request = store.getAll();
    request.onsuccess = () => {
      let results = request.result || [];
      if (sessionId) {
        results = results.filter(p => p.sessionId === sessionId);
      }
      results.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      resolve(results);
    };
    request.onerror = () => resolve([]);
  });
}

/**
 * 删除 UI 原型
 */
export function deleteUiPrototype(id) {
  return withStore('uiPrototypes', 'readwrite', (store, resolve) => {
    const request = store.delete(id);
    request.onsuccess = () => resolve(true);
    request.onerror = () => resolve(false);
  });
}

// ==================== 搜索 ====================

/**
 * 从所有活跃会话中搜索消息
 * @param {string} sessionId - 限定会话 ID，null 表示搜索所有活跃会话
 * @returns {Promise<Array<{session: string, index: number, role: string, content: string}>>}
 */
export function searchActiveSessionsMessages(sessionId) {
  if (sessionId) {
    // 指定 sessionId 时使用 O(1) 主键查询，避免全量加载所有会话
    return getSession(sessionId).then((session) => {
      if (!session) return [];
      const label = session.title || t('db.sessionLabel', { id: session.id?.slice(0, 8) });
      return (session.messageHistory || []).filter(msg => msg.content).map((msg, idx) => ({
        session: session.id,
        sessionLabel: label,
        index: idx,
        role: msg.role,
        content: msg.content,
      }));
    });
  }
  return getAllSessions().then((all) => {
    // 归档 / 回收站会话对用户已隐藏（只在收纳箱里可见），搜索里再挖得出来就自相矛盾了
    const sessions = all.filter((s) => !s.archivedAt && !s.deletedAt);
    const results = [];
    sessions.forEach((session) => {
      const label = session.title || t('db.sessionLabel', { id: session.id?.slice(0, 8) });
      (session.messageHistory || []).forEach((msg, idx) => {
        if (msg.content) {
          results.push({
            session: session.id,
            sessionLabel: label,
            index: idx,
            role: msg.role,
            content: msg.content,
          });
        }
      });
    });
    return results;
  });
}

/**
 * 获取所有归档会话的消息
 * @returns {Promise<Array<{session: string, index: number, role: string, content: string}>>}
 */
export function getArchivedSessionsMessages() {
  return getAllArchivedSessions().then((archiveSessions) => {
    const results = [];
    archiveSessions.forEach((session) => {
      const label = t('db.archivedLabel', { label: session.title || t('db.sessionLabel', { id: session.id?.slice(0, 8) }) });
      (session.messages || []).forEach((msg, idx) => {
        if (msg.content) {
          results.push({
            session: session.id,
            sessionLabel: label,
            index: idx,
            role: msg.role,
            content: msg.content,
          });
        }
      });
    });
    return results;
  });
}

// ==================== React Checkpoints CRUD ====================
//
// checkpoint 数据结构：
// {
//   sessionId: string,           // 主键
//   currentMessages: Array,      // 完整的 API 消息数组（含 tool_calls/tool 消息对）
//   executionLog: Array,         // 执行日志
//   iteration: number,           // 当前迭代次数
//   globalIteration: { value },  // 全局迭代计数
//   subtaskPlan: Object|null,    // 任务拆解计划
//   currentSubtaskIndex: number|null,  // 当前子任务索引
//   totalReflectionRounds: number,     // 反思轮数
//   model: string,               // 使用的模型
//   apiParams: Object,           // API 参数
//   taskContext: Object|null,    // 任务上下文（子任务/子代理）
//   tabId: number|null,          // 标签页 ID
//   callId: string|null,         // 调用 ID
//   interruptedReason: string,   // 中断原因
//   createdAt: number,           // 创建时间戳
//   updatedAt: number,           // 更新时间戳
// }

/**
 * 保存/更新 ReAct checkpoint
 *
 * 单写策略：常规轮次只写 IndexedDB；仅在 IndexedDB 写入失败时才回退
 * chrome.storage.local 兜底。
 *
 * 为什么不再双写：checkpoint 是全量现场（上下文消息 + 执行日志，MB 量级），长任务里
 * 每 5s 落一次。双写等于把同一份数据序列化两遍、写两块盘；其中 chrome.storage.local
 * 是 JSON 序列化 + LevelDB 落盘、且在浏览器进程里执行，是长任务卡顿外溢到其他页面的
 * 主要来源之一。改成单写后写入量减半，最慢的那条路径只在 IDB 故障时才走。
 *
 * 恢复语义不变：getReactCheckpoint 本来就优先 IndexedDB、失败再降级到
 * chrome.storage.local；deleteReactCheckpoint 也仍然两边都删。
 * @param {Object} checkpoint - 必须包含 sessionId
 * @returns {Promise<boolean>}
 */
export async function saveReactCheckpoint(checkpoint) {
  if (!checkpoint?.sessionId) return false;
  const now = Date.now();
  const data = {
    ...checkpoint,
    updatedAt: now,
    createdAt: checkpoint.createdAt || now,
  };
  const key = CHECKPOINT_KEY_PREFIX + checkpoint.sessionId;

  // ① 主存储：IndexedDB（常态路径，只写这一份）
  let idbOk = false;
  try {
    idbOk = await withStore('reactCheckpoints', 'readwrite', (store, resolve) => {
      const request = store.put(data);
      request.onsuccess = () => resolve(true);
      request.onerror = () => resolve(false);
    });
  } catch (e) {
    // IndexedDB 不可用（store 缺失/升级阻塞/连接已关闭）：走下面的兜底
    logger.warn('[Storage] IndexedDB save checkpoint failed, falling back to chrome.storage.local:', e.message);
  }
  if (idbOk) return true;

  // ② 兜底：仅在 IndexedDB 写入失败时写 chrome.storage.local，保证 checkpoint 不丢
  try {
    await chrome.storage.local.set({ [key]: data });
    logger.warn('[Storage] checkpoint saved to chrome.storage.local fallback');
    return true;
  } catch (e) {
    logger.error('[Storage] checkpoint save failed: IndexedDB 与 chrome.storage.local 均写入失败:', e.message);
    return false;
  }
}

/**
 * 获取指定会话的 ReAct checkpoint
 * 优先从 IndexedDB 读取，不存在时降级到 chrome.storage.local
 * @param {string} sessionId
 * @returns {Promise<Object|null>}
 */
export async function getReactCheckpoint(sessionId) {
  if (!sessionId) return null;

  // 优先尝试 IndexedDB
  try {
    const result = await withStore('reactCheckpoints', 'readonly', (store, resolve) => {
      const request = store.get(sessionId);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => resolve(null);
    });
    if (result) return result;
  } catch (e) {
    // IndexedDB 不可用，继续尝试 chrome.storage.local
  }

  // 降级：从 chrome.storage.local 读取
  try {
    const key = CHECKPOINT_KEY_PREFIX + sessionId;
    const data = await chrome.storage.local.get(key);
    return data[key] || null;
  } catch (e) {
    logger.warn('[Storage] chrome.storage.local read checkpoint failed:', e.message);
    return null;
  }
}

/**
 * 判断指定会话是否存在 ReAct checkpoint（只读主键，不解码现场）。
 *
 * 为什么单独一条通道：`getReactCheckpoint` 会把整份现场（上下文消息 + 执行日志，
 * MB 量级）结构化克隆进内存，而面板侧最高频的调用方只关心「在不在」——
 * 每条 resumable 消息渲染都会问一次，切会话时全量重建还会再问 N 次。
 * 长任务期间反复切会话，等于把 MB 级现场反复读进 SW，是内存飙高并连带
 * 扩展被回收的直接来源之一。
 *
 * `getKey` 只返回主键，不反序列化值；身份校验仍可覆盖 chrome.storage.local 兜底
 * （IDB 写失败时 checkpoint 只存在于 storage.local）。
 * @param {string} sessionId
 * @returns {Promise<boolean>}
 */
export async function checkReactCheckpointExists(sessionId) {
  if (!sessionId) return false;

  try {
    const key = await withStore('reactCheckpoints', 'readonly', (store, resolve) => {
      const request = store.getKey(sessionId);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => resolve(null);
    });
    if (key) return true;
  } catch (e) {
    // IndexedDB 不可用：继续用 storage.local 兜底判定
  }

  try {
    const fallbackKey = CHECKPOINT_KEY_PREFIX + sessionId;
    // getKeys 只取键名，不把兜底现场读进内存；老版本 Chrome 无此 API 时才退回 get
    if (typeof chrome.storage.local.getKeys === 'function') {
      const keys = await chrome.storage.local.getKeys();
      return Array.isArray(keys) && keys.includes(fallbackKey);
    }
    const data = await chrome.storage.local.get(fallbackKey);
    return !!data[fallbackKey];
  } catch (e) {
    logger.warn('[Storage] chrome.storage.local check checkpoint failed:', e.message);
    return false;
  }
}

/**
 * 删除指定会话的 ReAct checkpoint
 * 同时从 IndexedDB 和 chrome.storage.local 中删除
 * @param {string} sessionId
 * @returns {Promise<boolean>}
 */
export async function deleteReactCheckpoint(sessionId) {
  if (!sessionId) return false;
  let ok = false;

  // 从 chrome.storage.local 删除
  try {
    const key = CHECKPOINT_KEY_PREFIX + sessionId;
    await chrome.storage.local.remove(key);
    ok = true;
  } catch (e) {
    logger.warn('[Storage] chrome.storage.local delete checkpoint failed:', e.message);
  }

  // 从 IndexedDB 删除
  try {
    await withStore('reactCheckpoints', 'readwrite', (store, resolve) => {
      const request = store.delete(sessionId);
      request.onsuccess = () => resolve(true);
      request.onerror = () => resolve(false);
    });
    ok = true;
  } catch (e) {
    // IndexedDB 不可用，不影响
  }

  return ok;
}

/**
 * 获取所有 ReAct checkpoint（用于 TTL 清理和诊断）
 * 合并 IndexedDB 和 chrome.storage.local 中的结果
 * @returns {Promise<Array>}
 */
export async function getAllReactCheckpoints() {
  // 从 chrome.storage.local 获取所有 checkpoint
  let storageCheckpoints = [];
  try {
    // 只读取 checkpoint 前缀的 key。
    // storage.local 里同时存着会话历史、配置等大对象，get(null) 会把它们全部反序列化
    // 进 Service Worker 内存；长任务中 SW 被回收重启后，这次全量读取会形成明显的峰值。
    // getKeys 不可用（旧版 Chrome）时回退到原来的全量读取。
    let entries;
    if (typeof chrome.storage.local.getKeys === 'function') {
      const keys = (await chrome.storage.local.getKeys())
        .filter(key => key.startsWith(CHECKPOINT_KEY_PREFIX));
      entries = keys.length > 0 ? Object.entries(await chrome.storage.local.get(keys)) : [];
    } else {
      entries = Object.entries(await chrome.storage.local.get(null));
    }
    for (const [key, value] of entries) {
      if (key.startsWith(CHECKPOINT_KEY_PREFIX) && value?.sessionId) {
        storageCheckpoints.push(value);
      }
    }
  } catch (e) {
    logger.warn('[Storage] chrome.storage.local get all checkpoint failed:', e.message);
  }

  // 从 IndexedDB 获取
  let idbCheckpoints = [];
  try {
    idbCheckpoints = await withStore('reactCheckpoints', 'readonly', (store, resolve) => {
      const request = store.getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => resolve([]);
    });
  } catch (e) {
    // IndexedDB 不可用
  }

  // 合并去重（以 sessionId 为键，IndexedDB 优先）
  const merged = new Map();
  for (const cp of storageCheckpoints) {
    merged.set(cp.sessionId, cp);
  }
  for (const cp of idbCheckpoints) {
    merged.set(cp.sessionId, cp);
  }
  return Array.from(merged.values());
}

/**
 * 清理过期的 ReAct checkpoint（TTL: 7 天）
 * 应在 SW 启动时调用
 * @returns {Promise<number>} 清理的条数
 */
export async function cleanupExpiredReactCheckpoints() {
  const all = await getAllReactCheckpoints();
  const now = Date.now();
  const expired = all.filter(c => (c.updatedAt || 0) < now - REACT_CHECKPOINT_TTL_MS);
  if (expired.length === 0) return 0;

  let deleted = 0;
  for (const cp of expired) {
    const ok = await deleteReactCheckpoint(cp.sessionId);
    if (ok) deleted++;
  }
  logger.debug(`[IDB] cleanup ${deleted} expired ReAct checkpoint`);
  return deleted;
}

// ==================== Bookmarks CRUD ====================

/**
 * 获取所有收藏
 * @returns {Promise<Array>}
 */
export function getAllBookmarks() {
  return withStore('bookmarks', 'readonly', (store, resolve) => {
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => resolve([]);
  });
}

/**
 * 保存收藏
 * @param {Object} bookmark - { id, sessionId, messageId, content, sessionTitle, createdAt, pinned }
 * @returns {Promise<boolean>}
 */
export function putBookmark(bookmark) {
  return withStore('bookmarks', 'readwrite', (store, resolve) => {
    const request = store.put(bookmark);
    request.onsuccess = () => resolve(true);
    request.onerror = () => resolve(false);
  });
}

/**
 * 删除收藏
 * @param {string} id
 * @returns {Promise<boolean>}
 */
export function deleteBookmark(id) {
  return withStore('bookmarks', 'readwrite', (store, resolve) => {
    const request = store.delete(id);
    request.onsuccess = () => resolve(true);
    request.onerror = () => resolve(false);
  });
}

/**
 * 更新收藏的置顶状态
 * @param {string} id
 * @param {boolean} pinned
 * @returns {Promise<boolean>}
 */
export function updateBookmarkPin(id, pinned) {
  return withStore('bookmarks', 'readwrite', (store, resolve) => {
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const bm = getReq.result;
      if (!bm) { resolve(false); return; }
      bm.pinned = pinned;
      const putReq = store.put(bm);
      putReq.onsuccess = () => resolve(true);
      putReq.onerror = () => resolve(false);
    };
    getReq.onerror = () => resolve(false);
  });
}

// ==================== Scheduled Tasks CRUD ====================

/**
 * 获取单个定时任务
 */
export function getScheduledTask(id) {
  return withStore('scheduledTasks', 'readonly', (store, resolve) => {
    const request = store.get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => resolve(null);
  });
}

/**
 * 获取所有定时任务
 */
export function getAllScheduledTasks() {
  return withStore('scheduledTasks', 'readonly', (store, resolve) => {
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => resolve([]);
  });
}

/**
 * 保存/更新定时任务（put = insert or update）
 */
export function putScheduledTask(task) {
  return withStore('scheduledTasks', 'readwrite', (store, resolve) => {
    const request = store.put(task);
    request.onsuccess = () => resolve(true);
    request.onerror = () => resolve(false);
  });
}

/**
 * 删除定时任务
 */
export function deleteScheduledTask(id) {
  return withStore('scheduledTasks', 'readwrite', (store, resolve) => {
    const request = store.delete(id);
    request.onsuccess = () => resolve(true);
    request.onerror = () => resolve(false);
  });
}

// ==================== Todo CRUD ====================

/**
 * 获取全部待办
 */
export function getAllTodos() {
  return withStore('todos', 'readonly', (store, resolve) => {
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => resolve([]);
  });
}

/**
 * 保存/更新单条待办（put = insert or update）
 */
export function putTodo(todo) {
  return withStore('todos', 'readwrite', (store, resolve) => {
    const request = store.put(todo);
    request.onsuccess = () => resolve(true);
    request.onerror = () => resolve(false);
  });
}

/**
 * 批量保存待办（拖拽重排等场景，同一个事务内写完）
 * @param {Array<Object>} todos
 */
export function putTodos(todos) {
  if (!Array.isArray(todos) || todos.length === 0) return Promise.resolve(true);
  return withStore('todos', 'readwrite', (store, resolve) => {
    todos.forEach(todo => store.put(todo));
    resolve(true);
  });
}

/**
 * 删除单条待办
 */
export function deleteTodo(id) {
  return withStore('todos', 'readwrite', (store, resolve) => {
    const request = store.delete(id);
    request.onsuccess = () => resolve(true);
    request.onerror = () => resolve(false);
  });
}

/**
 * 批量删除待办（清除已完成）
 * @param {Array<string>} ids
 */
export function deleteTodos(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return Promise.resolve(true);
  return withStore('todos', 'readwrite', (store, resolve) => {
    ids.forEach(id => store.delete(id));
    resolve(true);
  });
}
