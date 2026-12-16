// agent/src/redact.js - 日志敏感信息脱敏
// 两层识别策略：
//   1. 高置信度密钥格式（sk- / ghp_ / AKIA / JWT / PEM 私钥 / URL 内嵌密码等）
//   2. 上下文启发式（敏感键名 + 赋值/命令行参数形式），兜住自定义格式的密钥
// 宁可少量误脱敏，也不能把明文密钥写进日志。

export const MASK = '***';

// 敏感键名片段（同时用于对象字段名与命令里的 key=value / key: value）
// pass/pwd/auth 为常见凭据缩写，加前后边界避免误伤 bypass、compass、author 等普通词
const KEY_WORDS = [
  'api[_-]?key', 'apikey',
  'access[_-]?key', 'secret[_-]?key', 'private[_-]?key',
  'client[_-]?secret',
  'password', 'passwd', 'passphrase',
  'token', 'secret',
  'authorization', 'x-api-key', 'credential', 'cookie',
  '(?<![a-z])(?:pass|pwd|auth)(?![a-z])',
].join('|');

// 键名允许前后缀：OPENAI_API_KEY / --access-token / --db-password 等
const KEY_NAME = `[A-Za-z0-9_.-]*(?:${KEY_WORDS})[A-Za-z0-9_.-]*`;

// 对象字段名（含 camelCase / snake_case / 全大写环境变量名），要求以敏感词结尾
const SENSITIVE_KEY_RE = new RegExp(`(?:${KEY_WORDS})$`, 'i');

// key=value / key: value / "key": / --key=
const ASSIGN_PREFIX_RE = new RegExp(`(${KEY_NAME}["']?\\s*[:=]\\s*)`, 'gi');

// --key value（空格分隔的 CLI 参数）
const FLAG_PREFIX_RE = new RegExp(`((?:^|\\s)--${KEY_NAME}\\s+)`, 'gi');

// 高置信度令牌格式
const TOKEN_PATTERNS = [
  // OpenAI / Anthropic / DeepSeek 等
  /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g,
  // GitHub PAT / OAuth / App token
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  // GitLab PAT
  /\bglpat-[A-Za-z0-9_-]{10,}\b/g,
  // AWS Access Key ID
  /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA)[0-9A-Z]{16}\b/g,
  // Google API Key
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  // Slack token
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  // npm / PyPI / HuggingFace token
  /\bnpm_[A-Za-z0-9]{30,}\b/g,
  /\bpypi-[A-Za-z0-9_-]{20,}\b/g,
  /\bhf_[A-Za-z0-9]{20,}\b/g,
  // JWT（header.payload.signature）
  /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g,
  // 阿里云 AccessKey ID
  /\bLTAI[0-9A-Za-z]{12,20}\b/g,
  // 腾讯云 SecretId
  /\bAKID[0-9A-Za-z]{13,}\b/g,
  // Telegram Bot Token
  /\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/g,
];

// 从 start 处的 { 或 [ 开始找配对的右括号，字符串内的括号不计入
function findBracketEnd(text, start) {
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let quote = null;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

// 读取敏感键后面的完整值：引号字符串、嵌套对象/数组或裸 token
function readSensitiveValue(text, pos) {
  const ch = text[pos];
  if (ch === undefined) return null;
  if (ch === '"' || ch === "'") {
    let i = pos + 1;
    while (i < text.length) {
      if (text[i] === '\\') { i += 2; continue; }
      if (text[i] === ch) return { end: i + 1, replacement: `${ch}${MASK}${ch}` };
      i++;
    }
    return { end: text.length, replacement: `${ch}${MASK}` };
  }
  if (ch === '{' || ch === '[') {
    const end = findBracketEnd(text, pos);
    // 对象/数组整体替换为带引号的字符串，既避免内部泄漏也保持 JSON 结构合法
    if (end !== -1) return { end, replacement: `"${MASK}"` };
    return { end: text.length, replacement: MASK };
  }
  const match = /^[^\s"'`;|&,}\)\]]+/.exec(text.slice(pos));
  if (!match) return null;
  return { end: pos + match[0].length, replacement: MASK };
}

// 按前缀正则扫描并用 readSensitiveValue 消费完整值，避免嵌套结构只替换左括号
function redactByValuePrefixes(text, prefixRe) {
  let out = '';
  let last = 0;
  prefixRe.lastIndex = 0;
  let match;
  while ((match = prefixRe.exec(text)) !== null) {
    const prefixStart = match.index;
    const prefixEnd = prefixStart + match[0].length;
    const parsed = readSensitiveValue(text, prefixEnd);
    if (!parsed) continue;
    out += text.slice(last, prefixStart) + match[0] + parsed.replacement;
    last = parsed.end;
    prefixRe.lastIndex = parsed.end;
  }
  return out + text.slice(last);
}

/**
 * 对任意文本做敏感信息脱敏（命令、参数、错误信息等）
 * @param {string} input
 * @returns {string}
 */
export function redactText(input) {
  if (typeof input !== 'string' || input.length === 0) return input;
  let out = input;

  // PEM 私钥块
  out = out.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, MASK);

  // URL 内嵌凭据：scheme://user:pass@host
  out = out.replace(/([A-Za-z][A-Za-z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/g, `$1$2:${MASK}@`);

  // Authorization / Proxy-Authorization 请求头
  out = out.replace(/((?:Proxy-)?Authorization\s*[:=]\s*)(["']?)[^\r\n"';|&]+/gi, `$1$2${MASK}`);

  // curl -u user:pass / --user user:pass
  out = out.replace(/(\s(?:-u|--user)\s+)(["']?)([^\s:"']+):([^\s:"']+)\2/gi, `$1$2$3:${MASK}$2`);

  // 已知令牌格式
  for (const re of TOKEN_PATTERNS) {
    out = out.replace(re, MASK);
  }

  // Bearer / Basic 令牌（Basic 要求含 base64 特征字符，避免误伤普通英文）
  out = out.replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${MASK}`);
  out = out.replace(/\b(Basic)\s+(?=[A-Za-z0-9+/=]*[0-9+/=])[A-Za-z0-9+/=]{8,}/gi, `$1 ${MASK}`);

  // 敏感键赋值与 CLI 参数
  out = redactByValuePrefixes(out, ASSIGN_PREFIX_RE);
  out = redactByValuePrefixes(out, FLAG_PREFIX_RE);

  return out;
}

/**
 * 递归脱敏对象/数组（不修改原对象）
 * @param {*} value
 * @param {string} [key] - 当前值所属字段名，命中敏感键名时整体替换
 * @returns {*}
 */
export function redactValue(value, key = '') {
  if (key && SENSITIVE_KEY_RE.test(key) && value !== null && value !== undefined && value !== '') {
    return MASK;
  }
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map((item) => redactValue(item));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactValue(v, k);
    }
    return out;
  }
  return value;
}

/**
 * 对日志详情/条目做脱敏
 * @param {Object} details
 * @returns {Object}
 */
export function redactDetails(details) {
  if (!details || typeof details !== 'object') return details;
  return redactValue(details);
}
