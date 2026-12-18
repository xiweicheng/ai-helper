// download_file 下载管理单元测试：schema / 确认粒度 / start / list / status / cancel
import { describe, it, expect, beforeEach, vi } from 'vitest';

const noop = () => {};

let downloadsList = [];
let downloadCalls = [];
let cancelCalls = [];
let lastError = null;
let nextDownloadId = 101;
let failNextDownload = false;
let failSearch = false;
let failCancel = false;

globalThis.chrome = {
  storage: {
    local: {
      get: (keys, cb) => {
        if (typeof cb === 'function') { cb({}); return; }
        return Promise.resolve({});
      },
      set: noop,
    },
    onChanged: { addListener: noop },
    session: { set: () => Promise.resolve(), get: () => Promise.resolve({}), remove: () => Promise.resolve() },
  },
  runtime: {
    get lastError() { return lastError; },
    getManifest: () => ({ content_scripts: [{ js: [] }] }),
    getURL: (p) => p,
    sendMessage: (msg, cb) => { if (typeof cb === 'function') cb({}); return Promise.resolve({}); },
    connect: () => ({ onMessage: { addListener: noop }, postMessage: noop, disconnect: noop }),
    onMessage: { addListener: noop },
  },
  tabs: {
    query: noop, get: noop, sendMessage: noop, create: noop, update: noop,
    remove: noop, reload: noop, captureVisibleTab: noop, onUpdated: { addListener: noop },
  },
  scripting: { executeScript: noop },
  notifications: { create: noop },
  downloads: {
    download: vi.fn((opts, cb) => {
      lastError = null;
      downloadCalls.push(opts);
      if (failNextDownload) {
        failNextDownload = false;
        lastError = { message: 'Network error' };
        cb && cb(undefined);
        return;
      }
      const id = nextDownloadId++;
      downloadsList.unshift({
        id,
        filename: opts.filename,
        url: opts.url,
        finalUrl: opts.url,
        state: 'in_progress',
        paused: false,
        bytesReceived: 25,
        totalBytes: 100,
        startTime: 1000,
        exists: false,
      });
      cb && cb(id);
    }),
    search: vi.fn((query, cb) => {
      lastError = null;
      if (failSearch) {
        lastError = { message: 'search failed' };
        cb([]);
        return;
      }
      let items = downloadsList.slice();
      if (query.id !== undefined) items = items.filter(i => i.id === query.id);
      if (query.limit != null) items = items.slice(0, query.limit);
      cb(items);
    }),
    cancel: vi.fn((id, cb) => {
      lastError = null;
      cancelCalls.push(id);
      if (failCancel) {
        lastError = { message: 'cancel failed' };
        cb && cb();
        return;
      }
      const item = downloadsList.find(i => i.id === id);
      if (item) {
        item.state = 'interrupted';
        item.error = 'USER_CANCELED';
      } else {
        lastError = { message: 'Invalid download ID' };
      }
      cb && cb();
    }),
  },
};

vi.mock('../../src/background/local-agent-client.js', () => ({
  execCommand: vi.fn(),
  execCommandWait: vi.fn(),
  createExecWebSocket: vi.fn(),
  stopCommand: vi.fn(),
  isAgentPaired: vi.fn(() => Promise.resolve(false)),
  getActiveAgent: vi.fn(async () => null),
  setAgentReachable: vi.fn(),
  checkAgentHealth: vi.fn(async () => false),
  writeFile: vi.fn(),
  downloadFile: vi.fn(),
}));

vi.mock('../../src/background/config.js', () => ({
  getStoredConfig: vi.fn(),
  getChatConfig: vi.fn(() => Promise.resolve({ customModelMap: {} })),
}));

vi.mock('../../src/background/stream-controller.js', () => ({
  sendAgentStream: vi.fn(),
  sendAgentStreamDone: vi.fn(),
}));

const { executeDownloadFile } = await import('../../src/background/tool-executor.js');
const { RAW_TOOLS, CONFIRMATION_REQUIRED_TOOLS, CONFIRMATION_ACTION_MAP } = await import('../../src/background/constants.js');

const schema = () => RAW_TOOLS.find(t => t.id === 'download_file');
const run = (args) => executeDownloadFile(args, 'tc-1');

beforeEach(() => {
  downloadsList = [];
  downloadCalls = [];
  cancelCalls = [];
  lastError = null;
  nextDownloadId = 101;
  failNextDownload = false;
  failSearch = false;
  failCancel = false;
  chrome.downloads.download.mockClear();
  chrome.downloads.search.mockClear();
  chrome.downloads.cancel.mockClear();
});

describe('download_file schema 与确认粒度', () => {
  it('支持 start/list/status/cancel，且仅 start 需要确认', () => {
    const tool = schema();
    expect(tool).toBeTruthy();
    expect(tool.requiresConfirmation).toBe(false);
    expect(tool.confirmationActions).toEqual(['start']);
    expect(CONFIRMATION_REQUIRED_TOOLS.has('download_file')).toBe(false);
    expect(CONFIRMATION_ACTION_MAP.download_file).toEqual(['start']);
    const props = tool.function.parameters.properties;
    expect(props.action.enum).toEqual(['start', 'list', 'status', 'cancel']);
    expect(tool.function.parameters.required).toEqual(['action']);
    expect(props.downloadId).toBeTruthy();
    expect(props.state.enum).toEqual(['in_progress', 'complete', 'interrupted']);
    expect(props.limit.minimum).toBe(1);
    expect(props.limit.maximum).toBe(100);
  });

  it('缺少或未知 action 返回明确失败', async () => {
    const missing = await run({ url: 'https://example.com/a.pdf' });
    expect(missing.success).toBe(false);
    expect(missing.content).toContain('action');

    const unknown = await run({ action: 'pause' });
    expect(unknown.success).toBe(false);
    expect(unknown.content).toContain('pause');
  });
});

describe('download_file start', () => {
  it('默认 saveAs=true，按传入 filename 下载并返回 downloadId', async () => {
    const res = await run({ action: 'start', url: 'https://example.com/report.pdf', filename: 'report.pdf' });
    expect(res.success).toBe(true);
    expect(downloadCalls).toHaveLength(1);
    expect(downloadCalls[0]).toEqual({
      url: 'https://example.com/report.pdf',
      filename: 'report.pdf',
      saveAs: true,
    });
    expect(res.downloadId).toBe(101);
    expect(res.filename).toBe('report.pdf');
    expect(res.tool_call_id).toBe('tc-1');
  });

  it('未传 filename 时从 URL 推导（去掉 query/hash），saveAs 可关闭', async () => {
    const res = await run({
      action: 'start',
      url: 'https://example.com/files/%E6%8A%A5%E5%91%8A.pdf?token=1#p2',
      saveAs: false,
    });
    expect(res.success).toBe(true);
    expect(downloadCalls[0].filename).toBe('报告.pdf');
    expect(downloadCalls[0].saveAs).toBe(false);
  });

  it('data URL 不生成超长文件名，按 MIME 推导扩展名', async () => {
    const res = await run({ action: 'start', url: 'data:image/png;base64,AAAA', filename: '' });
    expect(res.success).toBe(true);
    expect(downloadCalls[0].filename).toBe('download.png');
  });

  it('缺少 url 返回失败且不触发下载', async () => {
    const res = await run({ action: 'start' });
    expect(res.success).toBe(false);
    expect(res.content).toContain('URL');
    expect(downloadCalls).toHaveLength(0);
  });

  it('浏览器下载 API 报错时返回失败并带错误信息', async () => {
    failNextDownload = true;
    const res = await run({ action: 'start', url: 'https://example.com/a.pdf' });
    expect(res.success).toBe(false);
    expect(res.content).toContain('Network error');
  });
});

describe('download_file list', () => {
  beforeEach(() => {
    downloadsList = [
      { id: 3, filename: '/Users/me/Downloads/b.pdf', url: 'https://example.com/b.pdf', state: 'in_progress', paused: false, bytesReceived: 50, totalBytes: 100, startTime: 300, exists: false },
      { id: 2, filename: '/Users/me/Downloads/a.csv', url: 'https://example.com/a.csv', state: 'complete', paused: false, bytesReceived: 10, totalBytes: 10, startTime: 200, exists: true, endTime: 250 },
      { id: 1, filename: '/Users/me/Downloads/err.zip', url: 'https://example.com/err.zip', state: 'interrupted', paused: false, bytesReceived: 5, totalBytes: 20, startTime: 100, error: 'NETWORK_FAILED', canResume: true },
    ];
  });

  it('默认返回全部最近记录，包含进度/状态/存在性', async () => {
    const res = await run({ action: 'list' });
    expect(res.success).toBe(true);
    expect(res.downloads).toHaveLength(3);
    expect(res.downloads[0]).toMatchObject({
      downloadId: 3,
      state: 'in_progress',
      bytesReceived: 50,
      totalBytes: 100,
      percent: 50,
    });
    expect(res.downloads[1]).toMatchObject({
      downloadId: 2,
      state: 'complete',
      exists: true,
      percent: 100,
    });
    expect(res.downloads[2]).toMatchObject({
      downloadId: 1,
      state: 'interrupted',
      error: 'NETWORK_FAILED',
      canResume: true,
    });
    expect(res.content).toContain('/Users/me/Downloads/b.pdf');
  });

  it('state 过滤', async () => {
    const res = await run({ action: 'list', state: 'complete' });
    expect(res.downloads.map(d => d.downloadId)).toEqual([2]);
  });

  it('query 大小写不敏感匹配文件名或 URL', async () => {
    const byName = await run({ action: 'list', query: 'A.CSV' });
    expect(byName.downloads.map(d => d.downloadId)).toEqual([2]);
    const byUrl = await run({ action: 'list', query: 'EXAMPLE.COM/ERR' });
    expect(byUrl.downloads.map(d => d.downloadId)).toEqual([1]);
  });

  it('limit 限制返回条数并钳制到合法范围', async () => {
    const limited = await run({ action: 'list', limit: 2 });
    expect(limited.downloads.map(d => d.downloadId)).toEqual([3, 2]);

    const tooSmall = await run({ action: 'list', limit: 0 });
    expect(tooSmall.downloads).toHaveLength(1);
  });

  it('无匹配结果返回成功与空数组', async () => {
    const res = await run({ action: 'list', query: 'no-such-file' });
    expect(res.success).toBe(true);
    expect(res.downloads).toEqual([]);
    expect(res.content).toContain('没有匹配');
  });

  it('非法 state 返回失败', async () => {
    const res = await run({ action: 'list', state: 'paused' });
    expect(res.success).toBe(false);
    expect(res.content).toContain('paused');
  });

  it('data URL 在列表输出中会被截断，避免 base64 撑爆上下文', async () => {
    const payload = 'A'.repeat(5000);
    downloadsList = [{
      id: 9,
      filename: '/Users/me/Downloads/shot.png',
      url: `data:image/png;base64,${payload}`,
      state: 'complete',
      bytesReceived: 100,
      totalBytes: 100,
    }];
    const res = await run({ action: 'list' });
    expect(res.downloads[0].url.length).toBeLessThan(200);
    expect(res.downloads[0].url).toContain('data URL truncated');
    expect(res.content).not.toContain(payload);
  });

  it('查询下载记录失败返回错误', async () => {
    failSearch = true;
    const res = await run({ action: 'list' });
    expect(res.success).toBe(false);
    expect(res.content).toContain('search failed');
  });
});

describe('download_file status', () => {
  beforeEach(() => {
    downloadsList = [{
      id: 7,
      filename: '/Users/me/Downloads/x.pdf',
      url: 'https://example.com/x.pdf',
      state: 'in_progress',
      paused: false,
      bytesReceived: 3,
      totalBytes: 4,
      exists: false,
      mime: 'application/pdf',
    }];
  });

  it('缺少或非法 downloadId 返回明确失败', async () => {
    const missing = await run({ action: 'status' });
    expect(missing.success).toBe(false);
    expect(missing.content).toContain('downloadId');

    const invalid = await run({ action: 'status', downloadId: 'abc' });
    expect(invalid.success).toBe(false);
    expect(invalid.content).toContain('abc');

    const zero = await run({ action: 'status', downloadId: 0 });
    expect(zero.success).toBe(false);
  });

  it('返回单个下载的状态摘要', async () => {
    const res = await run({ action: 'status', downloadId: 7 });
    expect(res.success).toBe(true);
    expect(res.download).toMatchObject({
      downloadId: 7,
      filename: '/Users/me/Downloads/x.pdf',
      state: 'in_progress',
      percent: 75,
      mime: 'application/pdf',
    });
    expect(res.content).toContain('/Users/me/Downloads/x.pdf');
  });

  it('downloadId 不存在返回失败', async () => {
    const res = await run({ action: 'status', downloadId: 999 });
    expect(res.success).toBe(false);
    expect(res.content).toContain('999');
  });
});

describe('download_file cancel', () => {
  it('缺少 downloadId 返回失败', async () => {
    const res = await run({ action: 'cancel' });
    expect(res.success).toBe(false);
    expect(cancelCalls).toHaveLength(0);
  });

  it('不存在返回失败', async () => {
    const res = await run({ action: 'cancel', downloadId: 999 });
    expect(res.success).toBe(false);
    expect(cancelCalls).toHaveLength(0);
  });

  it('非 in_progress 状态拒绝取消', async () => {
    downloadsList = [{
      id: 5, filename: '/Users/me/Downloads/done.pdf', url: 'https://example.com/done.pdf',
      state: 'complete', bytesReceived: 10, totalBytes: 10,
    }];
    const res = await run({ action: 'cancel', downloadId: 5 });
    expect(res.success).toBe(false);
    expect(res.content).toContain('complete');
    expect(cancelCalls).toHaveLength(0);
  });

  it('取消进行中的下载并返回取消后的状态', async () => {
    downloadsList = [{
      id: 6, filename: '/Users/me/Downloads/big.zip', url: 'https://example.com/big.zip',
      state: 'in_progress', bytesReceived: 1, totalBytes: 100,
    }];
    const res = await run({ action: 'cancel', downloadId: 6 });
    expect(res.success).toBe(true);
    expect(cancelCalls).toEqual([6]);
    expect(res.download).toMatchObject({
      downloadId: 6,
      state: 'interrupted',
      error: 'USER_CANCELED',
    });
    expect(res.content).toContain('big.zip');
  });

  it('浏览器取消 API 报错时返回失败', async () => {
    downloadsList = [{
      id: 8, filename: '/Users/me/Downloads/big.zip', url: 'https://example.com/big.zip',
      state: 'in_progress', bytesReceived: 0, totalBytes: 10,
    }];
    failCancel = true;
    const res = await run({ action: 'cancel', downloadId: 8 });
    expect(res.success).toBe(false);
    expect(res.content).toContain('cancel failed');
  });
});
