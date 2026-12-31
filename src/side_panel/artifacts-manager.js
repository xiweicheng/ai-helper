// artifacts-manager.js - 任务文件产物管理
// 从任务执行日志（executionLog）中提取写文件操作，集中展示和管理产物文件。
// 提供定位到工作目录文件、预览文件等功能。

import { t, registerTranslations } from '../shared/i18n.js';
import { supportsPreview, getFileIcon, downloadFileStream, downloadFilesStream, getWorkspaceRoot, getHomeDir } from './workspace-manager.js';
import { locateFileInWorkspace, previewArtifactFile, closeWorkspacePreview, resolveWorkspaceAbsolutePath } from './workspace-panel.js';
import { showToast, copyToClipboard, checkFilesExistBatched } from './utils.js';
import logger from '../shared/logger.js';

// ============================================================
// 国际化
// ============================================================
registerTranslations('zh', {
  artifacts: {
    btnTitle: '文件产物（{count}）',
    modalTitle: '本次任务的文件产物',
    emptyHint: '本次任务没有产生文件产物',
    fileCol: '文件',
    sizeCol: '大小',
    typeCol: '类型',
    timeCol: '时间',
    actionCol: '操作',
    locate: '定位到文件',
    preview: '预览',
    closeBtn: '关闭',
    typeWrite: '写入',
    typeDelete: '删除',
    typeCreate: '创建',
    typeEdit: '编辑',
    typeOther: '操作',
    noWorkspace: '无法获取工作目录，请确认 Agent 已连接',
    locateFailed: '定位文件失败',
    fileNotFound: '目录已定位，但未找到该文件（可能已被删除）',
    previewFailed: '预览文件失败',
    previewNotSupported: '此文件类型不支持预览',
    totalCount: '共 {count} 个文件',
    badgeLabel: '产物',
    download: '下载',
    downloadFailed: '下载失败',
    copyFileName: '复制文件名',
    copyFilePath: '复制文件路径',
    copiedName: '已复制文件名：{name}',
    copiedPath: '已复制文件路径',
    dblClickHint: '双击文件名可预览',
    sortHint: '点击排序',
    serialCol: '序号',
  },
});

registerTranslations('en', {
  artifacts: {
    btnTitle: 'Artifacts ({count})',
    modalTitle: 'File Artifacts of This Task',
    emptyHint: 'No file artifacts produced in this task',
    fileCol: 'File',
    sizeCol: 'Size',
    typeCol: 'Type',
    timeCol: 'Time',
    actionCol: 'Actions',
    locate: 'Locate File',
    preview: 'Preview',
    closeBtn: 'Close',
    typeWrite: 'Write',
    typeDelete: 'Delete',
    typeCreate: 'Create',
    typeEdit: 'Edit',
    typeOther: 'Op',
    noWorkspace: 'Unable to access working directory. Please confirm the Agent is connected.',
    locateFailed: 'Failed to locate file',
    fileNotFound: 'Directory located, but file not found (may have been deleted)',
    previewFailed: 'Failed to preview file',
    previewNotSupported: 'Preview not supported for this file type',
    totalCount: '{count} files in total',
    badgeLabel: 'Artifacts',
    download: 'Download',
    downloadFailed: 'Download failed',
    copyFileName: 'Copy File Name',
    copyFilePath: 'Copy File Path',
    copiedName: 'Copied file name: {name}',
    copiedPath: 'File path copied',
    dblClickHint: 'Double-click to preview',
    sortHint: 'Click to sort',
    serialCol: '#',
  },
});

// ============================================================
// 产物提取：从 executionLog 中解析写文件操作
// ============================================================

/**
 * 规范化路径
 * 末位斜杠一并去除：产物路径常带目录尾斜杠（git status --short 的未跟踪目录
 * `?? tool-results/`、mkdir/cp 的尾斜杠参数、ls -F 输出等），尾斜杠会让
 * getFileName 只能取到空串，最终渲染成「没有名称的目录行」。
 * 根路径 '/' 与 Windows 盘符根 'X:/' 保留，避免把路径削成空串。
 */
function normalizePath(p) {
  const norm = (p || '').replace(/\\/g, '/').replace(/\/+/g, '/');
  const trimmed = norm.replace(/\/+$/, '');
  if (!trimmed) return norm ? '/' : '';
  if (/^[A-Za-z]:$/.test(trimmed)) return trimmed + '/';
  return trimmed;
}

/**
 * 从文件路径提取文件名
 */
function getFileName(filePath) {
  if (!filePath) return '';
  const normalized = normalizePath(filePath).replace(/\/+$/, '');
  const parts = normalized.split('/');
  return parts[parts.length - 1] || '';
}

/**
 * 从文件路径提取扩展名（小写）
 */
function getFileExt(filePath) {
  if (!filePath) return '';
  const name = getFileName(filePath);
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.substring(idx + 1).toLowerCase() : '';
}

/**
 * HTML 转义（防注入）
 */
function escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ============================================================
// Bash 花括号扩展解析
// ============================================================

/**
 * 按分隔符拆分字符串，但忽略嵌套在花括号 {} 内部的分隔符
 * 例: splitTopLevel('dir/{a,b} x', ' \t') → ['dir/{a,b}', 'x']
 *     splitTopLevel('a,{b,c},d', ',') → ['a', '{b,c}', 'd']
 * @param {string} s - 输入字符串
 * @param {string} separators - 分隔符集合（每个字符都是一个分隔符）
 * @returns {string[]}
 */
function splitTopLevel(s, separators) {
  const sepSet = new Set(separators);
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of s) {
    if (ch === '{') depth++;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    if (depth === 0 && sepSet.has(ch)) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

/**
 * 递归解析花括号扩展（兼容 Bash 语义）
 * 支持:
 *   {a,b}        → a, b
 *   pre{a,b}post → preapost, prebpost
 *   {a,b}{c,d}   → ac, ad, bc, bd（多层嵌套）
 *   {single}     → {single}（无逗号不展开）
 * @param {string} str - 输入字符串
 * @returns {string[]}
 */
function expandBraces(str) {
  const firstOpen = str.indexOf('{');
  if (firstOpen === -1) return [str];

  // 找到与第一个 { 匹配的 }
  let depth = 0;
  let firstClose = -1;
  for (let i = firstOpen; i < str.length; i++) {
    if (str[i] === '{') depth++;
    else if (str[i] === '}') {
      depth--;
      if (depth === 0) {
        firstClose = i;
        break;
      }
    }
  }
  // 括号不匹配，不做展开
  if (firstClose === -1) return [str];

  const prefix = str.substring(0, firstOpen);
  const inner = str.substring(firstOpen + 1, firstClose);
  const suffix = str.substring(firstClose + 1);

  const options = splitTopLevel(inner, ',').map(o => o.trim());
  // 无逗号 → 不展开（如 {single}）
  if (options.length <= 1) return [str];

  const results = [];
  for (const opt of options) {
    // 每个选项内部也可能包含嵌套的花括号
    for (const expandedOpt of expandBraces(opt)) {
      for (const tail of expandBraces(suffix)) {
        results.push(prefix + expandedOpt + tail);
      }
    }
  }
  return results;
}

/**
 * 批量处理路径数组：先展开花括号，再调用 resolveFn 解析为绝对路径（去重）
 * @param {string[]} paths - 原始路径数组（可能含花括号扩展）
 * @param {function} resolveFn - 解析函数 (rawPath: string) => string
 * @returns {string[]} - 展开并解析后的绝对路径列表
 */
function expandAndResolvePaths(paths, resolveFn) {
  const results = [];
  const seen = new Set();
  for (const p of paths) {
    if (!p) continue;
    for (const expanded of expandBraces(p)) {
      if (!expanded) continue;
      const resolved = resolveFn(expanded);
      if (!resolved || seen.has(resolved)) continue;
      seen.add(resolved);
      results.push(resolved);
    }
  }
  return results;
}

/**
 * 从 observation 中尝试解析出路径
 * @param {string|object} observation
 * @returns {string|null}
 */
function extractPathFromObservation(observation) {
  if (!observation) return null;
  let obs = observation;
  if (typeof obs === 'string') {
    try {
      obs = JSON.parse(obs);
    } catch {
      // 非 JSON 字符串，尝试正则提取路径
      const match = obs.match(/["']?path["']?\s*[:=]\s*["']([^"']+)["']/i);
      if (match) return match[1];
      return null;
    }
  }
  if (obs && typeof obs === 'object') {
    return obs.path || obs.filePath || obs.file_path || obs.result?.path || null;
  }
  return null;
}

/**
 * 从 agent_exec 命令字符串中解析写入的文件路径
 * 支持：echo > file、echo >> file、touch、mkdir、cp、cat > file、tee 等模式
 * 支持 Bash 花括号扩展：mkdir -p dir/{a,b}、touch {x,y}.txt
 * @param {string} command - 完整的命令字符串
 * @returns {{path: string, isDir: boolean}[]} - 提取出的文件路径列表（绝对路径或相对路径）
 */
/**
 * 按 && 和 ; 分割命令链（忽略花括号内部）
 * heredoc 内容整体并入当前片段，避免内容中的 && / ; 破坏分割
 */
function splitCommandChain(command) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (ch === '{') depth++;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    if (depth === 0 && ch === '<' && command[i + 1] === '<') {
      // heredoc：内容整体并入 current，直到结束标记行，避免内容中的 && / ; 破坏分割
      const end = findHeredocEnd(command, i);
      if (end > i) {
        current += command.substring(i, end);
        i = end - 1;
        continue;
      }
    }
    if (depth === 0 && ch === ';') {
      parts.push(current);
      current = '';
    } else if (depth === 0 && ch === '&' && command[i + 1] === '&') {
      parts.push(current);
      current = '';
      i++;
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

/**
 * 定位 heredoc 内容结束位置（<< 之后到结束标记行末尾）
 * @returns {number} 结束下标（不含），未找到返回 -1
 */
function findHeredocEnd(command, startIdx) {
  const m = command.substring(startIdx).match(/^<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?/);
  if (!m) return -1;
  const delimiter = m[1];
  const contentStart = startIdx + m[0].length;
  const rest = command.substring(contentStart);
  const closeRe = new RegExp('\\n\\s*' + delimiter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*(?=\\n|$)');
  const closeMatch = rest.match(closeRe);
  if (!closeMatch) return -1;
  return contentStart + closeMatch.index + closeMatch[0].length;
}

/**
 * 获取路径的父目录（用于归集"本任务创建的目录根"）
 */
function getParentDirPath(p) {
  const normalized = normalizePath(p || '').replace(/\/$/, '');
  if (!normalized) return '';
  const idx = normalized.lastIndexOf('/');
  return idx > 0 ? normalized.substring(0, idx) : '';
}

// 只读查看类命令黑名单：仅列举/统计已有内容，输出不应被解析为新产物
const INSPECTION_VERBS = new Set(['du', 'df', 'stat', 'wc', 'file', 'cat', 'head', 'tail', 'grep', 'rg']);

/**
 * 判断命令链是否全部由只读查看类命令组成（如 du -sh ... && du -ah ... | sort）
 * 此类命令的列表输出不应被兜底解析为产物
 */
function isInspectionOnlyCommand(command) {
  if (!command || typeof command !== 'string') return false;
  const parts = splitCommandChain(command);
  if (parts.length === 0) return false;
  for (const part of parts) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    // 剥离环境变量赋值前缀（VAR=x cmd）
    while (tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) tokens.shift();
    if (!tokens.length) continue;
    let verb = tokens[0].split('/').pop().toLowerCase();
    if (verb === 'sudo' && tokens.length > 1) verb = tokens[1].split('/').pop().toLowerCase();
    if (!INSPECTION_VERBS.has(verb)) return false;
  }
  return true;
}

/**
 * 判断路径是否位于某个已创建的根目录之下
 */
function isPathUnderAnyRoot(path, roots) {
  const eq = p => path === p || path.startsWith(p.endsWith('/') ? p : p + '/');
  return [...roots].some(eq);
}

/**
 * 跟踪命令中的 cd 链，返回最终工作目录
 * 用于观察输出解析时确定 ./ 相对路径的基准目录
 */
function trackCommandCwd(command, initialCwd) {
  if (!command || typeof command !== 'string') return initialCwd || '';
  let cwd = initialCwd || '';
  for (const part of splitCommandChain(command)) {
    const trimmed = part.trim();
    const cdMatch = trimmed.match(/^cd\s+(.+?)\s*$/);
    if (!cdMatch) continue;
    const target = cdMatch[1].trim().replace(/^['"]|['"]$/g, '');
    if (target.startsWith('/')) {
      cwd = target;
    } else if (target.startsWith('~/')) {
      // ~ 无法在侧边栏展开为真实家目录：按独立基准保存，
      // 避免与 cwd 拼出 workspace/~/xxx 假路径
      cwd = target;
    } else if (target === '..') {
      cwd = cwd ? (normalizePath(cwd).replace(/\/[^/]+$/, '') || '/') : '..';
    } else {
      cwd = cwd ? normalizePath(cwd.replace(/\/$/, '') + '/' + target) : normalizePath(target);
    }
  }
  return cwd;
}

function extractFilesFromAgentExec(command, initialCwd) {
  if (!command || typeof command !== 'string') return [];

  const results = [];
  let cwd = initialCwd || ''; // 初始工作目录（来自 agent_exec 的 params.cwd）

  const parts = splitCommandChain(command);

  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    // 剥离引号内内容：防止引号内的 > < | 等特殊字符被误识别为 shell 操作符
    // 保留引号本身以维持参数边界，仅将引号内文本替换为空
    const stripped = trimmed
      .replace(/"[^"]*"/g, '""')
      .replace(/'[^']*'/g, "''");

    // cd 命令：更新当前工作目录
    const cdMatch = trimmed.match(/^cd\s+(.+?)\s*$/);
    if (cdMatch) {
      const target = cdMatch[1].trim().replace(/^['"]|['"]$/g, '');
      if (target.startsWith('/')) {
        cwd = target;
      } else if (target.startsWith('~/')) {
        // ~ 无法展开为真实家目录：按独立基准保存，避免拼出 cwd/~/xxx 假路径
        cwd = target;
      } else if (target === '..') {
        cwd = cwd ? (normalizePath(cwd).replace(/\/[^/]+$/, '') || '/') : '..';
      } else {
        // 相对路径 cd：无论 cwd 是否已设置都累积拼接
        cwd = cwd ? normalizePath(cwd.replace(/\/$/, '') + '/' + target) : normalizePath(target);
      }
      continue;
    }

    /** 将相对路径转为绝对路径 */
    const resolvePath = (p) => {
      p = p.replace(/^['"]|['"]$/g, '');
      // ~/ 前缀视为不可展开的家目录基准，不与 cwd 拼接（避免 cwd/~/xxx 假路径）
      if (!p.startsWith('/') && !p.startsWith('~/') && cwd) {
        p = normalizePath(cwd.replace(/\/$/, '') + '/' + p);
      }
      return normalizePath(p);
    };

    // ── heredoc 内联脚本：python3 - <<'EOF' ... EOF / bash <<EOF ... EOF ──
    // 脚本内容未写入独立文件，直接从命令字符串中提取内容做静态分析，
    // 追踪脚本内部创建的字面量路径（动态拼接路径无法静态解析，依赖观察输出兜底）
    const heredocMatch = trimmed.match(/^(\S+)\s+.*<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?\s*\n([\s\S]*?)\n\s*\2\s*$/);
    if (heredocMatch) {
      const interpreter = heredocMatch[1].split('/').pop().toLowerCase();
      const scriptContent = heredocMatch[3];
      let ext = null;
      if (/^python[\d.]*$/.test(interpreter)) ext = 'py';
      else if (/^(ba)?sh$/.test(interpreter)) ext = 'sh';
      if (ext) {
        for (const dp of extractDerivedFilesFromScript(scriptContent, ext)) {
          if (!dp) continue;
          results.push({ path: resolvePath(dp), isDir: false });
        }
        continue;
      }
      // cat 等其它解释器的 heredoc（如 cat > file << EOF）：不分析内容，
      // 交由下方 cat > file 模式提取目标文件
    }

    // mkdir -p dir/{a,b}（使用 stripped 避免引号内干扰）
    const mkdirMatch = stripped.match(/^mkdir\s+(?:-[a-z]+\s+)*(.+?)$/);
    if (mkdirMatch) {
      const dirs = splitTopLevel(mkdirMatch[1], ' \t')
        .map(d => d.trim())
        .filter(d => d && !d.startsWith('-') && d !== '""' && d !== "''");
      const expanded = expandAndResolvePaths(dirs, resolvePath);
      for (const d of expanded) results.push({ path: d, isDir: true });
      continue;
    }

    // touch {x,y}.txt
    const touchMatch = stripped.match(/^touch\s+(.+)$/);
    if (touchMatch) {
      const fileList = splitTopLevel(touchMatch[1], ' \t')
        .map(f => f.trim())
        .filter(f => f && !f.startsWith('-') && f !== '""' && f !== "''");
      const expanded = expandAndResolvePaths(fileList, resolvePath);
      for (const f of expanded) results.push({ path: f, isDir: false });
      continue;
    }

    let filePath = null;

    // echo "..." > file 或 >> file（重定向在末尾，使用 stripped 避免引号内 > 被误匹配）
    const redirectMatch = stripped.match(/\s[>]{1,2}\s*['"]?([^\s|&;'"]+)['"]?\s*$/);
    if (redirectMatch) {
      filePath = redirectMatch[1];
    }

    // cat > file
    if (!filePath) {
      const catMatch = stripped.match(/^cat\s+>\s*['"]?([^\s|&;'"]+)['"]?/);
      if (catMatch) filePath = catMatch[1];
    }

    // cp src ... dest（dest 是最后一个参数，使用原始 trimmed 保留完整路径）
    if (!filePath) {
      const cpMatch = trimmed.match(/^cp\s+(?:-[a-zA-Z]+\s+)*(?:.+?\s+)+?['"]?([^\s|&;'"]+)['"]?\s*$/);
      if (cpMatch) filePath = cpMatch[1];
    }

    // tee file（使用 stripped，避免匹配引号内作为文本内容的 tee）
    if (!filePath) {
      const teeMatch = stripped.match(/tee\s+(?:-[a-zA-Z]+\s+)*['"]?([^\s|&;'"]+)['"]?/);
      if (teeMatch) filePath = teeMatch[1];
    }

    if (filePath) {
      const expanded = expandAndResolvePaths([filePath], resolvePath);
      for (const f of expanded) results.push({ path: f, isDir: false });
    }
  }

  return results;
}

// ============================================================
// 脚本内容分析：从脚本文件中提取可能创建的文件路径
// ============================================================

/**
 * 从脚本文件内容中提取可能创建的文件路径
 * 当 agent 写入脚本后又执行它时，脚本内部创建的文件也能被追踪为产物。
 * 跨平台支持：
 *   - Unix Shell（.sh/.bash/.zsh）
 *   - Windows CMD 批处理（.bat/.cmd）
 *   - PowerShell（.ps1）
 *   - Python（.py）
 * @param {string} content - 脚本文件内容
 * @param {string} ext - 文件扩展名（小写）
 * @returns {string[]} - 提取到的文件路径列表
 */
function extractDerivedFilesFromScript(content, ext) {
  if (!content || typeof content !== 'string') return [];
  const results = [];
  const lines = content.split('\n');

  if (['sh', 'bash', 'zsh'].includes(ext)) {
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      // 重定向: > file 或 >> file
      const redirectMatches = [...trimmed.matchAll(/[>]{1,2}\s*['"]?([^\s|&;>'"]+)['"]?/g)];
      for (const m of redirectMatches) {
        if (m[1] && !m[1].startsWith('/dev/')) results.push(m[1]);
      }
      // mkdir -p dir
      const mkdirMatch = trimmed.match(/^mkdir\s+(?:-[a-z]+\s+)*(.+?)$/);
      if (mkdirMatch) {
        const dirs = splitTopLevel(mkdirMatch[1], ' \t')
          .map(d => d.trim()).filter(d => d && !d.startsWith('-'));
        results.push(...dirs);
      }
      // touch file
      const touchMatch = trimmed.match(/^touch\s+(.+)$/);
      if (touchMatch) {
        const files = splitTopLevel(touchMatch[1], ' \t')
          .map(f => f.trim()).filter(f => f && !f.startsWith('-'));
        results.push(...files);
      }
      // cp src ... dest
      const cpMatch = trimmed.match(/^cp\s+(?:-[a-zA-Z]+\s+)*(?:.+?\s+)+?['"]?([^\s|&;'"]+)['"]?\s*$/);
      if (cpMatch) results.push(cpMatch[1]);
      // tee file
      const teeMatch = trimmed.match(/tee\s+(?:-[a-zA-Z]+\s+)*['"]?([^\s|&;'"]+)['"]?/);
      if (teeMatch) results.push(teeMatch[1]);
    }
  }

  // ── Windows CMD 批处理 (.bat / .cmd) ──
  else if (ext === 'bat' || ext === 'cmd') {
    for (const line of lines) {
      // 去掉 @ 前缀（如 @echo off）
      let trimmed = line.trim().replace(/^@/, '');
      if (!trimmed) continue;
      const upper = trimmed.toUpperCase();
      // 跳过注释行: REM ... 或 :: ...
      if (/^REM\b/i.test(trimmed) || trimmed.startsWith('::')) continue;
      // 跳过 echo 输出命令（echo text > file 除外，由下方重定向统一处理）
      if (/^ECHO\b/i.test(trimmed) && !/[>]{1,2}/.test(trimmed)) continue;

      // 重定向: > file 或 >> file（CMD 通用，覆盖 echo > file 等）
      const redirectMatches = [...trimmed.matchAll(/[>]{1,2}\s*"?([^\s|&;>"]+)"?/g)];
      for (const m of redirectMatches) {
        if (m[1] && m[1].toUpperCase() !== 'NUL') results.push(m[1]);
      }
      // mkdir / md dir
      const mkdirMatch = trimmed.match(/^(?:mkdir|md)\s+(?:"([^"]+)"|(\S+))/i);
      if (mkdirMatch) results.push(mkdirMatch[1] || mkdirMatch[2]);
      // copy src dest（最后一个参数是目标）
      const copyMatch = trimmed.match(/^copy\s+(?:\/\S+\s+)*(?:.+?\s+)+?"?([^\s|&;"]+)"?\s*$/i);
      if (copyMatch) results.push(copyMatch[1]);
      // xcopy src dest /flags
      const xcopyMatch = trimmed.match(/^xcopy\s+(?:\/\S+\s+)*(?:"[^"]+"|\S+)\s+(?:"([^"]+)"|(\S+))/i);
      if (xcopyMatch) results.push(xcopyMatch[1] || xcopyMatch[2]);
      // type nul > file（创建空文件，已由重定向覆盖）
    }
  }

  // ── PowerShell (.ps1) ──
  else if (ext === 'ps1') {
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      // 重定向: > file 或 >> file（PowerShell 也支持）
      const redirectMatches = [...trimmed.matchAll(/[>]{1,2}\s*"?([^\s|;>'"]+)"?/g)];
      for (const m of redirectMatches) {
        if (m[1] && m[1].toUpperCase() !== 'NUL') results.push(m[1]);
      }
      // Set-Content / Out-File / Add-Content -Path "path" 或 位置参数
      const psWriteMatch = trimmed.match(
        /(?:Set-Content|Out-File|Add-Content)\s+(?:-[\w]+\s+)*"?([^";\s|]+)"?/i
      );
      if (psWriteMatch) results.push(psWriteMatch[1]);
      // New-Item -Path "path" [-ItemType file|directory]
      const newItemMatch = trimmed.match(/New-Item\s+(?:-[\w]+\s+)*-Path\s+"?([^";\s|]+)"?/i);
      if (newItemMatch) results.push(newItemMatch[1]);
      // New-Item "path" -ItemType file/directory（位置参数在前）
      const newItemPosMatch = trimmed.match(/New-Item\s+"?([^";\s|]+)"?\s+(?:-[\w]+\s+)*-ItemType/i);
      if (newItemPosMatch) results.push(newItemPosMatch[1]);
      // Copy-Item src -Destination "path"
      const copyMatch = trimmed.match(/Copy-Item\s+(?:-[\w]+\s+)*"?([^";\s|]+)"?\s+(?:-[\w]+\s+)*-Destination\s+"?([^";\s|]+)"?/i);
      if (copyMatch) results.push(copyMatch[2]);
      // Move-Item src -Destination "path"
      const moveMatch = trimmed.match(/Move-Item\s+(?:-[\w]+\s+)*"?([^";\s|]+)"?\s+(?:-[\w]+\s+)*-Destination\s+"?([^";\s|]+)"?/i);
      if (moveMatch) results.push(moveMatch[2]);
    }
  }

  // ── Python (.py) ──
  else if (ext === 'py') {
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      // open('path', 'w'/'a'/'x')
      const openMatch = trimmed.match(/open\s*\(\s*['"]([^'"]+)['"]\s*,\s*['"][wax][+]?['"]/);
      if (openMatch) results.push(openMatch[1]);
      // os.makedirs / os.mkdir
      const makedirsMatch = trimmed.match(/os\.(?:makedirs|mkdir)\s*\(\s*['"]([^'"]+)['"]/);
      if (makedirsMatch) results.push(makedirsMatch[1]);
      // shutil.copy2 / shutil.copy / shutil.move
      const shutilMatch = trimmed.match(/shutil\.(?:copy2?|move)\s*\([^,]+,\s*['"]([^'"]+)['"]/);
      if (shutilMatch) results.push(shutilMatch[1]);
      // pathlib.Path('path').write_text / .write_bytes / .touch / .mkdir
      const pathlibMatch = trimmed.match(/Path\s*\(\s*['"]([^'"]+)['"]\s*\)\s*\.\s*(?:write_text|write_bytes|touch|mkdir)/);
      if (pathlibMatch) results.push(pathlibMatch[1]);
    }
  }

  // 去重并过滤不可静态解析的路径（含变量引用、纯相对路径片段等）
  const seen = new Set();
  return results.filter(p => {
    if (!p || seen.has(p)) return false;
    seen.add(p);
    // 过滤含未解析变量引用的路径：$VAR / ${VAR}（Unix）、%VAR%（Windows CMD）
    if (/\$[\w({]|%[\w]+%/.test(p)) return false;
    // 至少包含一个路径分隔符（/ 或 \）或扩展名，才视为有效文件路径
    return p.includes('/') || p.includes('\\') || p.includes('.');
  });
}

/**
 * 从 agent_exec 的观察输出中解析文件/目录路径（列表类命令的兜底解析）
 * 覆盖场景：内联 heredoc 脚本动态生成文件（路径无法静态解析）后，
 * 通过 ls -R / find 等命令展示目录结构，从输出中反推产物路径。
 * 支持两种输出格式：
 *   - ls -R：目录头（./dir:）+ 条目（目录头之前的条目为根目录条目）
 *   - find：整路径（./a/b/c.txt）
 * 仅解析以 ./ 开头的相对路径，避免 ls -la 等带权限位的输出被误识别。
 * 注意：调用方需自行把关（如仅在本任务有创建操作时才采信结果），
 * 本函数不区分"新建文件"与"已有文件的列举"。
 * @param {string} observation - 观察输出文本
 * @param {string} cwd - 命令执行后的最终工作目录（相对路径的基准）
 * @param {string} [command] - 原始命令（用于识别 find -type d/f）
 * @returns {{path: string, isDir: boolean}[]} - 绝对路径列表
 */
function extractPathsFromListOutput(observation, cwd, command) {
  if (!observation || typeof observation !== 'string') return [];
  if (observation.startsWith('{') || observation.startsWith('[')) return [];
  const tokens = observation.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  // 常见非产物条目黑名单
  const IGNORED = new Set(['total', '.', '..', '...', '.git', '.DS_Store', 'node_modules', '__pycache__', '.learnings', 'dist', '.trae']);
  // 权限位 token（drwxr-xr-x@ / -rw-r--r--@）：出现则说明是 ls -la 类输出，
  // 禁用无 ./ 前缀的路径解析，避免权限位/用户名/时间被误识别为路径
  const hasPermTokens = tokens.some(tk => /^[d-][rwx-]{9}[@+*]?$/.test(tk));

  // find -type d / -type f：区分目录与文件
  // 仅当命令中只有一个 find -type 时，用其类型作为无扩展名路径的兜底分类；
  // 命令同时含 find -type d 与 find -type f（如脚本分别列出目录和文件）时，
  // 按首个匹配无法区分两个列表，改由扩展名启发式分类，避免文件被误判为目录
  const findTypeList = command ? [...command.matchAll(/find\b[\s\S]*?-type\s+([df])/g)].map(m => m[1]) : [];
  const findType = findTypeList.length === 1 ? findTypeList[0] : null;

  // 非法路径字符：HTML 标签碎片、引号、shell 操作符等（如 </td></tr>、'../.env')、#!/usr/bin/env）
  // 出现即说明 token 来自命令输出中的正文/代码/HTML 而非文件列表，直接拒绝
  const INVALID_PATH_CHARS = /[<>"'`|&;()[\]*?#!]/;

  // relPath → isDir（目录标记优先：同一路径既作为文件又作为目录出现时，取目录）
  const map = new Map();
  const add = (rel, isDir) => {
    if (!rel || IGNORED.has(rel) || /^\d+$/.test(rel)) return;
    if (INVALID_PATH_CHARS.test(rel)) return;
    if (!map.has(rel) || isDir) map.set(rel, isDir);
  };
  const resolve = (rel) => {
    if (rel.startsWith('/')) return normalizePath(rel);
    return normalizePath((cwd ? cwd.replace(/\/$/, '') + '/' : '') + rel);
  };
  // 目录启发式：最后一段无扩展名视为目录（find -type d 输出的目录通常无扩展名）
  const looksLikeDir = (rel) => {
    const name = rel.split('/').pop() || '';
    return !name.includes('.');
  };

  // 以 ./ 开头且以 : 结尾的 token 视为 ls -R 目录头（目录名不含冒号，排除 grep path:line 格式）
  const hasDirHeaders = tokens.some(tk => /^\.\/([^:]+):$/.test(tk) && tk.length > 3);

  if (hasDirHeaders) {
    // ── ls -R 格式 ──
    const dirHeaders = new Set();
    for (const tk of tokens) {
      const m = tk.match(/^\.\/([^:]+):$/);
      if (m && m[1]) dirHeaders.add(m[1]);
    }
    let currentDir = null; // null = 根目录条目阶段（目录头之前）
    for (const tk of tokens) {
      const dirMatch = tk.match(/^\.\/([^:]+):$/);
      if (dirMatch && dirMatch[1]) {
        currentDir = dirMatch[1];
        add(currentDir, true);
        continue;
      }
      if (tk.startsWith('./')) {
        // find 风格整路径（与 ls -R 混排）
        const rel = tk.slice(2);
        if (rel && !IGNORED.has(rel)) add(rel, dirHeaders.has(rel) || (looksLikeDir(rel) && findType !== 'f'));
        continue;
      }
      // 带 -l 的 ls -R 输出含权限位，只解析目录头，跳过条目
      if (IGNORED.has(tk) || tk.startsWith('-') || hasPermTokens || tk.endsWith('...')) continue;
      if (currentDir === null) {
        // 根目录条目：仅接受含 . 的裸文件名，或后续有目录头的目录名
        if (tk.includes('.') || dirHeaders.has(tk)) add(tk, dirHeaders.has(tk));
      } else {
        // 目录条目；无 ./ 前缀的 find 整路径混排（含 /）直接作为完整路径
        if (tk.includes('/')) {
          add(tk, dirHeaders.has(tk) || looksLikeDir(tk));
          continue;
        }
        const rel = currentDir + '/' + tk;
        add(rel, dirHeaders.has(rel) || looksLikeDir(rel));
      }
    }
  } else {
    // ── find 格式（含无 ./ 前缀的相对路径，如脚本内 find "$ROOT" 的输出）──
    for (const tk of tokens) {
      if (IGNORED.has(tk) || tk.startsWith('-') || tk.startsWith('=') || tk.endsWith('...')) continue;
      // 排除 grep path:line、key=value、时间（10:30）、文件大小（4.0K）等非路径 token
      if (tk.includes(':') || tk.includes('=')) continue;
      if (/^\d+$/.test(tk) || /^[\d.]+[KMGTPE]?B?$/i.test(tk)) continue;
      let rel = null;
      if (tk.startsWith('./')) {
        if (tk.length <= 2) continue;
        rel = tk.slice(2);
      } else if (!hasPermTokens) {
        // 无前缀相对路径：含 / 的路径，或含扩展名的文件名（根目录名等裸名跳过）
        if (!tk.includes('/') && !/^.+\.[a-zA-Z0-9]+$/.test(tk)) continue;
        rel = tk;
      } else {
        continue;
      }
      if (!rel || IGNORED.has(rel)) continue;
      add(rel, looksLikeDir(rel) && findType !== 'f');
    }
  }

  const results = [];
  for (const [rel, isDir] of map) {
    results.push({ path: resolve(rel), isDir });
  }
  return results;
}

/**
 * 从 agent_exec 命令中提取通过 cat > file << 'EOF' 内联写入的脚本
 * 与 agent_file write 写入的脚本同等对待，执行后可追踪脚本内创建的文件
 * @param {string} command - 命令字符串
 * @returns {{path: string, content: string, ext: string}[]}
 */
function extractScriptsFromAgentExec(command) {
  if (!command || typeof command !== 'string') return [];
  const results = [];
  const re = /cat\s+>\s*['"]?(\S+)['"]?\s*<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?\s*\n([\s\S]*?)\n\s*\2\s*(?=\n|$)/g;
  let m;
  while ((m = re.exec(command)) !== null) {
    const path = m[1];
    const ext = getFileExt(path);
    if (['sh', 'bash', 'zsh', 'bat', 'cmd', 'ps1', 'py'].includes(ext)) {
      results.push({ path: normalizePath(path), content: m[3], ext });
    }
  }
  return results;
}

/**
 * 检测 agent_exec 命令是否在执行已知脚本文件，返回脚本路径或 null
 * 跨平台支持：
 *   - Unix: bash/sh/python/node ./script.sh
 *   - Windows CMD: cmd /c script.bat, script.bat
 *   - Windows PowerShell: powershell -File script.ps1
 */
function detectScriptExecution(command, knownScriptPaths) {
  if (!command || typeof command !== 'string') return null;
  const trimmed = command.trim();
  for (const scriptPath of knownScriptPaths) {
    const scriptName = getFileName(scriptPath);
    const escapedName = scriptName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedPath = scriptPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // 同时生成反斜杠版本的路径模式（Windows 路径可能用 \）
    const escapedPathBs = scriptPath.replace(/\//g, '\\').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    const pattern = new RegExp(
      // Unix: bash script.sh / sh script.sh
      `(?:^|[;\\s&|])(?:ba)?sh\\s+.*${escapedName}|` +
      // Unix: python script.py
      `(?:^|[;\\s&|])python[23]?\\s+.*${escapedName}|` +
      // Unix: node script.js
      `(?:^|[;\\s&|])node\\s+.*${escapedName}|` +
      // Unix: ./script.sh 或 /path/to/script.sh
      `(?:^|[;\\s&|])\\.?/${escapedName}|` +
      // Windows CMD: cmd /c script.bat
      `(?:^|[;\\s&|])cmd(?:\\.exe)?\\s+(?:/c|/k)\\s+.*${escapedName}|` +
      // Windows PowerShell: powershell -File script.ps1
      `(?:^|[;\\s&|])(?:powershell|pwsh)(?:\\.exe)?\\s+(?:-[\w-]+\\s+)*-File\\s+.*${escapedName}|` +
      // 直接绝对/相对路径执行（/ 或 \\ 分隔）
      `(?:^|[;\\s&|])${escapedPath}|` +
      `(?:^|[;\\s&|])${escapedPathBs}`
    );
    if (pattern.test(trimmed)) return scriptPath;
  }
  return null;
}

/**
 * 从 agent_exec 的命令中提取被删除的文件路径
 * 跨平台支持：
 *   - Unix: rm file、rm -rf dir
 *   - Windows CMD: del/erase file、rmdir/rd /s dir
 *   - PowerShell: Remove-Item [-Recurse] path
 * @param {string} command - 命令字符串
 * @returns {{path: string, isDir: boolean}[]}
 */
function extractFilesFromRm(command, initialCwd) {
  if (!command || typeof command !== 'string') return [];
  const results = [];
  let cwd = initialCwd || ''; // 初始工作目录（来自 agent_exec 的 params.cwd）

  const resolvePath = (p) => {
    p = p.replace(/^['"]|['"]$/g, '');
    // ~/ 前缀视为不可展开的家目录基准，不与 cwd 拼接（与 extractFilesFromAgentExec 保持一致）
    // 兼容 Windows 路径：如果不是以 / 或盘符(X:\) 开头，则用 cwd 拼接
    if (!p.startsWith('/') && !p.startsWith('~/') && !/^[A-Za-z]:[\\/]/.test(p) && cwd) {
      p = normalizePath(cwd.replace(/\/$/, '') + '/' + p);
    }
    return normalizePath(p);
  };

  const parts = splitCommandChain(command);

  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    // cd 跟踪（兼容 Windows cd 和盘符切换）
    const cdMatch = trimmed.match(/^cd\s+(?:\/[dD]\s+)?(.+?)\s*$/);
    if (cdMatch) {
      const target = cdMatch[1].trim().replace(/^['"]|['"]$/g, '');
      if (target.startsWith('/') || /^[A-Za-z]:/.test(target)) {
        cwd = normalizePath(target);
      } else if (target.startsWith('~/')) {
        // ~ 无法展开为真实家目录：按独立基准保存，避免拼出 cwd/~/xxx 假路径
        cwd = target;
      } else if (target === '..') {
        cwd = cwd ? (normalizePath(cwd).replace(/\/[^/]+$/, '') || '/') : '..';
      } else {
        // 相对路径 cd：无论 cwd 是否已设置都累积拼接
        cwd = cwd ? normalizePath(cwd.replace(/\/$/, '') + '/' + target) : normalizePath(target);
      }
      continue;
    }

    // ── Unix: rm [-flags] files... ──
    const rmMatch = trimmed.match(/^rm\s+((?:-[a-zA-Z]+\s+)*)(.+)$/);
    if (rmMatch) {
      const flags = rmMatch[1];
      const fileArgs = rmMatch[2];
      const isRecursive = /r|R/i.test(flags);
      const files = splitTopLevel(fileArgs, ' \t')
        .map(f => f.trim()).filter(f => f && !f.startsWith('-'));
      const expanded = expandAndResolvePaths(files, resolvePath);
      for (const p of expanded) results.push({ path: p, isDir: isRecursive });
      continue;
    }

    // ── Windows CMD: del / erase [-flags] files... ──
    const delMatch = trimmed.match(/^(?:del|erase)\s+((?:\/[a-zA-Z]+\s+)*)(.+)$/i);
    if (delMatch) {
      const flags = delMatch[1];
      const fileArgs = delMatch[2];
      const files = splitTopLevel(fileArgs, ' \t')
        .map(f => f.trim()).filter(f => f && !f.startsWith('/'));
      const expanded = expandAndResolvePaths(files, resolvePath);
      for (const p of expanded) results.push({ path: p, isDir: false });
      continue;
    }

    // ── Windows CMD: rmdir / rd [-flags] dirs... ──
    const rdMatch = trimmed.match(/^(?:rmdir|rd)\s+((?:\/[a-zA-Z]+\s+)*)(.+)$/i);
    if (rdMatch) {
      const flags = rdMatch[1];
      const dirArgs = rdMatch[2];
      const isRecursive = /s|S/i.test(flags);
      const dirs = splitTopLevel(dirArgs, ' \t')
        .map(f => f.trim()).filter(f => f && !f.startsWith('/'));
      const expanded = expandAndResolvePaths(dirs, resolvePath);
      for (const p of expanded) results.push({ path: p, isDir: isRecursive });
      continue;
    }

    // ── PowerShell: Remove-Item [-Recurse] [-Force] path ──
    const psRmMatch = trimmed.match(/^Remove-Item\s+((?:-[\w-]+\s+)*(?:"[^"]+"|\S+)?(?:\s+(?:-[\w-]+\s+)*(?:"[^"]+"|\S+))*)/i);
    if (psRmMatch) {
      const fullArgs = psRmMatch[1];
      const isRecursive = /-Recurse/i.test(fullArgs);
      // 提取非 flag 参数（路径）
      const pathArgs = [...fullArgs.matchAll(/(?:"([^"]+)"|(?<![-\/])(\S+))/g)]
        .map(m => m[1] || m[2])
        .filter(p => p && !p.startsWith('-'));
      const expanded = expandAndResolvePaths(pathArgs, resolvePath);
      for (const p of expanded) results.push({ path: p, isDir: isRecursive });
      continue;
    }
  }

  return results;
}

/**
 * 从 executionLog 中提取所有文件产物（写/创建/编辑文件操作）
 * @param {Array} executionLog - 执行日志
 * @returns {Array} 产物列表 [{ path, fileName, toolName, action, size, timestamp, status, type }]
 *   type: 'directory' | 'file'
 */
export function extractArtifactsFromExecutionLog(executionLog) {
  if (!Array.isArray(executionLog) || executionLog.length === 0) return [];

  const artifacts = [];
  const seenPaths = new Set(); // 去重

  // 按时间排序
  const sortedLog = [...executionLog].sort(
    (a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0)
  );

  // ── 预扫描：收集脚本文件内容（agent_file 写入 + agent_exec heredoc 内联写入），用于后续脚本执行时追踪派生文件 ──
  const scriptContentMap = new Map(); // scriptPath → { content, ext }
  for (const entry of sortedLog) {
    if (entry.nodeType !== 'tool_exec' || entry.status === 'failed') continue;
    if (entry.action?.name === 'agent_file') {
      let p = entry.action.params;
      if (typeof p === 'string') { try { p = JSON.parse(p); } catch { continue; } }
      if (!p || p.action !== 'write' || typeof p.content !== 'string') continue;
      const path = normalizePath(p.path || p.filePath || '');
      const ext = getFileExt(path);
      if (['sh', 'bash', 'zsh', 'bat', 'cmd', 'ps1', 'py'].includes(ext)) {
        scriptContentMap.set(path, { content: p.content, ext });
      }
    } else if (entry.action?.name === 'agent_exec') {
      // cat > script.sh << 'EOF' ... EOF 内联写入的脚本也可追踪派生文件
      const rawParams = entry.action.params;
      const command = typeof rawParams === 'string' ? rawParams : (rawParams && typeof rawParams === 'object' ? rawParams.command : null);
      if (typeof command === 'string') {
        for (const s of extractScriptsFromAgentExec(command)) {
          if (!scriptContentMap.has(s.path)) scriptContentMap.set(s.path, { content: s.content, ext: s.ext });
        }
      }
    }
  }

  // 已知脚本路径列表（用于检测 agent_exec 是否在执行某个已写入的脚本）
  const knownScriptPaths = [...scriptContentMap.keys()];

  // 删除路径追踪：path → { isDir, timestamp }
  const deletedPaths = new Map();

  // 时序把关：仅当删除发生在产物最后一次创建之后（含同时刻，
  // 覆盖 touch f && rm f 同条命令场景）才应标记为已删除；
  // 删除后被重建的文件实际存在，不得标记（时间戳缺失时保持旧行为采信）
  const isDeletedAfterCreate = (artifactTs, dpInfo) => {
    if (!dpInfo || artifactTs == null || dpInfo.timestamp == null) return true;
    return new Date(dpInfo.timestamp || 0).getTime() >= new Date(artifactTs || 0).getTime();
  };

  // 本任务创建的目录根集合（各写操作产物的父目录 + cd 进入的目录）：
  // 兜底解析列表输出时，只有位于这些目录之下的路径才可能是"新建产物"，
  // 避免 ls/du/find 查看既有目录时把已有文件误识别为产物
  const createdRoots = new Set();

  // 时序把关：截至当前条目，任务是否已发生过写操作（写文件/执行脚本/heredoc）。
  // 纯只读任务的根集合恒为空，观察输出中列举的已有文件必然全部被归属过滤丢弃
  let hadWriteSoFar = false;

  for (const entry of sortedLog) {
    if (entry.nodeType !== 'tool_exec') continue;
    if (!entry.action) continue;

    const toolName = entry.action.name || '';
    let params = entry.action.params;
    if (params == null) continue;
    if (typeof params === 'string') {
      try { params = JSON.parse(params); } catch { continue; }
    }
    if (typeof params !== 'object') continue;

    // agent_exec: 从 shell 命令中解析写入的文件路径
    if (toolName === 'agent_exec') {
      const command = params.command || '';
      if (!command) continue;

      // ── 脚本执行检测：如果命令在运行已写入的脚本，提取脚本内容中创建的文件 ──
      const executedScript = detectScriptExecution(command, knownScriptPaths);
      if (executedScript && entry.status !== 'failed') {
        const scriptInfo = scriptContentMap.get(executedScript);
        if (scriptInfo) {
          const derivedPaths = extractDerivedFilesFromScript(scriptInfo.content, scriptInfo.ext);
          for (const dp of derivedPaths) {
            if (!dp) continue;
            const resolvedPath = dp.startsWith('/') ? normalizePath(dp) : normalizePath(dp);
            if (seenPaths.has(resolvedPath)) {
              const idx = artifacts.findIndex(a => a.path === resolvedPath);
              if (idx >= 0) artifacts.splice(idx, 1);
            }
            seenPaths.add(resolvedPath);
            artifacts.push({
              path: resolvedPath,
              fileName: getFileName(resolvedPath),
              toolName,
              action: 'typeCreate',
              size: 0,
              timestamp: entry.timestamp || null,
              status: entry.status || 'unknown',
              type: 'file',
            });
          }
        }
      }

      // ── rm 命令检测：追踪文件删除 ──
      if (entry.status !== 'failed') {
        const rmCandidates = extractFilesFromRm(command, params.cwd);
        for (const rmCandidate of rmCandidates) {
          deletedPaths.set(rmCandidate.path, { isDir: rmCandidate.isDir, timestamp: entry.timestamp });
        }
      }

      const candidates = extractFilesFromAgentExec(command, params.cwd);
      // 本条命令创建的目录归入根集合（供后续条目兜底解析判断路径归属）
      for (const candidate of candidates) {
        if (candidate && candidate.path) {
          const root = candidate.isDir ? candidate.path : getParentDirPath(candidate.path);
          if (root) createdRoots.add(root);
        }
      }
      for (const candidate of candidates) {
        const filePath = candidate && candidate.path;
        if (!filePath) continue;

        // 去重（同一路径只保留最后一次操作）
        if (seenPaths.has(filePath)) {
          const idx = artifacts.findIndex(a => a.path === filePath);
          if (idx >= 0) artifacts.splice(idx, 1);
        }
        seenPaths.add(filePath);

        if (entry.status === 'failed') continue;

        artifacts.push({
          path: filePath,
          fileName: getFileName(filePath),
          toolName,
          action: 'typeCreate',
          size: 0,
          timestamp: entry.timestamp || null,
          status: entry.status || 'unknown',
          type: candidate.isDir ? 'directory' : 'file',
        });
      }

      // 本条命令是否确有创建操作（静态解析出写路径/执行已知脚本/heredoc 内联脚本）
      const hasWriteInEntry = candidates.length > 0 || !!executedScript || /<<-?/.test(command);

      // ── 观察输出兜底解析：ls -R / find 列表输出中的路径 ──
      // 覆盖内联 heredoc 脚本动态生成文件（路径无法静态解析）的场景：
      // 脚本执行后通过 ls -R / find 展示目录结构时，从输出中反推产物路径。
      // 仅在本条命令确有创建操作（写文件/执行脚本/heredoc 内联脚本）时直接采信；
      // 否则仅采信位于本任务已创建目录之下的路径，避免单纯查看既有目录
      // （ls / du / find 等）时把已有文件误识别为产物
      if (entry.status !== 'failed' && typeof entry.observation === 'string') {
        const finalCwd = trackCommandCwd(command, params.cwd);
        // 命令链含 cd：视为显式进入目标目录操作（如 cd newdir && ls -R），
        // cd 后的最终目录归入根集合。仅当任务已发生过写操作时才采信：
        // 否则 cd 进既有目录的只读任务（cd skills/x && cat ...）会把 cd 目录
        // 自证为"已创建根"，使输出中列举的已有文件全部通过归属过滤被误识别为产物
        if (/\bcd\s/.test(command) && finalCwd && (hasWriteInEntry || hadWriteSoFar)) {
          createdRoots.add(normalizePath(finalCwd));
        }
        let observedPaths = extractPathsFromListOutput(entry.observation, finalCwd, command);
        if (observedPaths.length > 0 && !hasWriteInEntry) {
          if (isInspectionOnlyCommand(command)) {
            observedPaths = [];
          } else {
            observedPaths = observedPaths.filter(op => isPathUnderAnyRoot(op.path, createdRoots));
          }
        }
        for (const op of observedPaths) {
          if (seenPaths.has(op.path)) {
            const idx = artifacts.findIndex(a => a.path === op.path);
            if (idx >= 0) artifacts.splice(idx, 1);
          }
          seenPaths.add(op.path);
          artifacts.push({
            path: op.path,
            fileName: getFileName(op.path),
            toolName,
            action: 'typeCreate',
            size: 0,
            timestamp: entry.timestamp || null,
            status: entry.status || 'unknown',
            type: op.isDir ? 'directory' : 'file',
          });
        }
      }
      // 更新时序写标记：仅成功的写操作计入（供后续条目的 cd 入根与兜底解析把关）
      if (entry.status !== 'failed' && hasWriteInEntry) hadWriteSoFar = true;
      continue;
    }

    let filePath = null;
    let actionLabel = 'typeOther';

    // agent_file: action=write 或 action=delete
    if (toolName === 'agent_file') {
      const action = params.action;
      if (action === 'write') {
        filePath = params.path || params.filePath;
        actionLabel = 'typeWrite';
      } else if (action === 'delete') {
        // 标记文件已删除
        const delPath = normalizePath(params.path || params.filePath || '');
        if (delPath && entry.status !== 'failed') {
          deletedPaths.set(delPath, { isDir: false, timestamp: entry.timestamp });
        }
        continue;
      } else {
        continue;
      }
    }
    // file_upload: 上传文件到工作目录
    else if (toolName === 'file_upload') {
      filePath = params.path || params.filePath || params.filename;
      actionLabel = 'typeCreate';
    }
    // download_file: 下载文件到工作目录，跳过
    else if (toolName === 'download_file') {
      continue;
    }
    // 其他可能的写文件工具（自定义扩展）
    else if (params.file_path && (params.content !== undefined || params.action === 'write' || params.action === 'create')) {
      filePath = params.file_path;
      actionLabel = params.action === 'create' ? 'typeCreate' : 'typeWrite';
    }

    if (!filePath) continue;

    // 尝试从 observation 中获取真实路径（Agent 可能返回规范化的路径）
    const obsPath = extractPathFromObservation(entry.observation);
    const finalPath = normalizePath(obsPath || filePath);
    if (!finalPath) continue;

    // 去重（同一路径只保留最后一次操作）
    if (seenPaths.has(finalPath)) {
      const idx = artifacts.findIndex(a => a.path === finalPath);
      if (idx >= 0) artifacts.splice(idx, 1);
    }
    seenPaths.add(finalPath);

    // 只记录成功的写操作
    if (entry.status === 'failed') continue;

    // 写入文件的父目录归入根集合（供列表输出兜底解析判断路径归属）
    const writeParent = getParentDirPath(finalPath);
    if (writeParent) createdRoots.add(writeParent);
    hadWriteSoFar = true;

    // 尝试从 observation 中获取文件大小
    let size = 0;
    if (entry.observation) {
      let obs = entry.observation;
      if (typeof obs === 'string') {
        try { obs = JSON.parse(obs); } catch {}
      }
      if (obs && typeof obs === 'object') {
        size = obs.size || obs.fileSize || obs.file_size || 0;
      }
    }

    artifacts.push({
      path: finalPath,
      fileName: getFileName(finalPath),
      toolName,
      action: actionLabel,
      size,
      timestamp: entry.timestamp || null,
      status: entry.status || 'unknown',
      type: 'file',
    });
  }

  // ── 后处理：将后续被删除的文件标记为 deleted ──
  // 处理场景：文件先被创建（已 push 到 artifacts），后续被 rm/agent_file delete 删除
  if (deletedPaths.size > 0) {
    const deletedPathList = [...deletedPaths.keys()];
    /**
     * 后缀路径匹配：当一个路径是绝对路径，另一个是相对路径时，
     * 通过检查绝对路径是否以相对路径结尾（在路径段边界处）来匹配
     * 解决场景：agent_file write 创建绝对路径文件，后续 rm 在无 cwd 时产生相对路径
     */
    const isPathMatch = (artifactPath, deletedPath) => {
      if (artifactPath === deletedPath) return true;
      // 一个是绝对路径，一个是相对路径时，尝试后缀匹配
      const isAbsA = artifactPath.startsWith('/');
      const isAbsD = deletedPath.startsWith('/');
      if (isAbsA && !isAbsD) {
        return artifactPath.endsWith('/' + deletedPath) || artifactPath.endsWith(deletedPath);
      }
      if (isAbsD && !isAbsA) {
        return deletedPath.endsWith('/' + artifactPath) || deletedPath.endsWith(artifactPath);
      }
      return false;
    };

    for (const artifact of artifacts) {
      if (!artifact.deleted) {
        // 先精确匹配，再后缀匹配（绝对/相对），最后递归删除目录的包含匹配；
        // 均叠加时序把关：删除早于产物最后一次创建的（先清理后重建/删除后重建）不标记
        if ((deletedPaths.has(artifact.path) && isDeletedAfterCreate(artifact.timestamp, deletedPaths.get(artifact.path))) || deletedPathList.some(dp => {
          const dpInfo = deletedPaths.get(dp);
          if (!isDeletedAfterCreate(artifact.timestamp, dpInfo)) return false;
          if (isPathMatch(artifact.path, dp)) return true;
          // rm -rf dir 递归删除：目录内的文件/子目录一并标记为已删除
          return dpInfo && dpInfo.isDir && (artifact.path.startsWith(dp + '/') || artifact.path.startsWith(dp + '\\'));
        })) {
          artifact.deleted = true;
        }
      }
    }
  }

  // 空文件名产物（如路径只剩根 '/'）无法展示也无法定位，直接丢弃
  return artifacts.filter(a => a && a.fileName);
}

/**
 * 从 assistant 最终回答文本中解析 AI 声明的产物
 * 标记格式：[[artifact:路径|可选说明]]
 * @param {string} text
 * @returns {Array<{path:string, note:string}>}
 */
export function parseDeclaredArtifactsFromText(text) {
  if (!text || typeof text !== 'string') return [];
  const out = [];
  const seen = new Set();
  const re = /\[\[artifact:([^\]|]+)(?:\|([^\]]*))?\]\]/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const path = (m[1] || '').trim();
    const note = (m[2] || '').trim();
    if (!path) continue;
    // 变量引用路径无法静态确定真实文件名，丢弃（沿用既有约定）
    if (/\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|%[A-Za-z0-9_]+%/.test(path)) continue;
    const norm = declaredDedupKey(path);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push({ path, note });
  }
  return out;
}

/**
 * 产物去重键：规范化 + 剥离前导 ./，使 a.xlsx 与 ./a.xlsx 判为同一
 * @param {string} p
 * @returns {string}
 */
function declaredDedupKey(p) {
  return normalizePath(p).replace(/^\.\//, '');
}

/**
 * 将声明产物并入静态分析产物，按规范化路径去重
 * @param {Array} artifacts - extractArtifactsFromExecutionLog 的结果（会被补 source 字段）
 * @param {Array<{path,note}>} declared
 * @returns {Array} 合并后的新数组
 */
export function mergeDeclaredArtifacts(artifacts, declared) {
  const merged = (artifacts || []).map(a => ({ ...a, source: a.source || 'static' }));
  const normKeys = merged.map(a => declaredDedupKey(a.path));
  for (const d of (declared || [])) {
    const norm = declaredDedupKey(d.path);
    if (!norm) continue;
    // 声明路径末尾带斜杠时同样取不到文件名（如 [[artifact:dist/]]），仍归一化为目录名
    const declaredName = getFileName(d.path);
    if (!declaredName) continue;
    // 完全相同，或声明的相对路径与某静态绝对路径尾段一致 → 判为同一文件（把说明补到已有项，不新增重复行）
    let hitIdx = normKeys.indexOf(norm);
    if (hitIdx === -1) hitIdx = normKeys.findIndex(k => k.endsWith('/' + norm));
    if (hitIdx !== -1) {
      const hit = merged[hitIdx];
      if (hit && d.note && !hit.note) hit.note = d.note;
      continue;
    }
    normKeys.push(norm);
    merged.push({
      path: d.path,
      fileName: declaredName,
      toolName: 'declared',
      action: 'typeCreate',
      size: 0,
      timestamp: null,
      status: 'unknown',
      type: 'file',
      source: 'declared',
      note: d.note || '',
    });
  }
  return merged;
}

/**
 * 一站式：静态分析 + 声明解析 + 合并去重
 * @param {Array} executionLog
 * @param {string|null} rawContent - assistant 原始回答文本（含标记）
 * @returns {Array}
 */
export function buildArtifactsForMessage(executionLog, rawContent) {
  const staticArtifacts = extractArtifactsFromExecutionLog(executionLog);
  const declared = parseDeclaredArtifactsFromText(rawContent);
  return mergeDeclaredArtifacts(staticArtifacts, declared);
}

/**
 * 判断是否可预览的文件（代理到 workspace-manager.supportsPreview）
 */
function canPreview(filePath) {
  try {
    return supportsPreview(filePath);
  } catch (e) {
    return false;
  }
}

// ============================================================
// 产物弹框 UI
// ============================================================

let modalOverlay = null;
// 单击行定位的防抖定时器：双击文件名会先触发两次单击（click）再触发 dblclick，
// 立即定位会在预览前展开工作目录面板（用户期望双击只预览），
// 延迟 250ms 等待 dblclick 取消 pending 定位
let pendingLocateTimer = null;
// 从自定义问答浮层打开的产物弹框：定位/预览需要把工作目录面板抬到浮层之上
let modalAbovePopup = false;
let railAbovePopupObserver = null;

/**
 * 将右侧轨道（工作目录面板的层叠父级）临时抬到浮层窗口与产物弹框之上，
 * 面板收起后自动恢复原层级，避免轨道入口长期压住浮层。
 */
function elevateWorkspaceAbovePopup() {
  if (typeof document === 'undefined') return;
  const rail = document.querySelector('.side-rail');
  const panel = document.getElementById('workspacePanel');
  if (!rail || !panel) return;
  rail.classList.add('above-popup');
  if (typeof MutationObserver === 'undefined') return;
  if (railAbovePopupObserver) railAbovePopupObserver.disconnect();
  railAbovePopupObserver = new MutationObserver(() => {
    if (!panel.classList.contains('expanded')) {
      clearWorkspaceAbovePopup();
    }
  });
  railAbovePopupObserver.observe(panel, { attributes: true, attributeFilter: ['class'] });
}

/** 恢复轨道默认层级并停止监听 */
function clearWorkspaceAbovePopup() {
  if (railAbovePopupObserver) {
    railAbovePopupObserver.disconnect();
    railAbovePopupObserver = null;
  }
  const rail = typeof document !== 'undefined' ? document.querySelector('.side-rail') : null;
  if (rail) rail.classList.remove('above-popup');
}

// 排序状态
let artifactsSortKey = null; // 'name' | 'type' | 'time'
let artifactsSortDir = 1;    // 1 升序, -1 降序

/**
 * 格式化时间戳为 HH:MM:SS
 */
function formatHHMMSS(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * 根据当前排序状态对产物列表排序
 */
function sortArtifacts(list) {
  if (!artifactsSortKey) return list;
  const dir = artifactsSortDir;
  return [...list].sort((a, b) => {
    let va, vb;
    if (artifactsSortKey === 'name') {
      va = (a.fileName || a.path || '').toLowerCase();
      vb = (b.fileName || b.path || '').toLowerCase();
    } else if (artifactsSortKey === 'type') {
      va = a.type || 'file';
      vb = b.type || 'file';
    } else {
      va = new Date(a.timestamp || 0).getTime();
      vb = new Date(b.timestamp || 0).getTime();
    }
    if (va < vb) return -dir;
    if (va > vb) return dir;
    return 0;
  });
}

/**
 * 生成单个产物行 HTML
 * 只展示有效产物（工作目录内且实际存在），无需 deleted/outside 状态标记
 */
function buildArtifactRowHtml(a, idx) {
  const icon = getFileIcon(a.fileName, a.type);
  const typeText = t(`artifacts.${a.action}`);
  const timeText = formatHHMMSS(a.timestamp);
  const previewable = canPreview(a.fileName);
  const nameTitle = `${escapeHtml(a.path)} · ${t('artifacts.dblClickHint')}`;
  return `
    <tr class="artifacts-row" data-idx="${idx}" data-path="${escapeHtml(a.path)}" data-name="${escapeHtml(a.fileName)}">
      <td class="col-index">${idx + 1}</td>
      <td class="col-file">
        <span class="artifact-icon">${icon}</span>
        <span class="artifact-name" title="${nameTitle}">${escapeHtml(a.fileName)}</span>
        <button class="artifact-copy-btn" title="${t('artifacts.copyFileName')}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="13" height="13">
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
          </svg>
        </button>
      </td>
      <td class="col-type">${typeText}</td>
      <td class="col-time">${timeText}</td>
      <td class="col-action">
        <button class="artifact-action-btn download-btn" title="${t('artifacts.download')}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="7 10 12 15 17 10"/>
            <line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
        </button>
        <button class="artifact-action-btn locate-btn" title="${t('artifacts.locate')}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14">
            <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/>
            <circle cx="12" cy="10" r="3"/>
          </svg>
        </button>
        ${previewable ? `
        <button class="artifact-action-btn preview-btn" title="${t('artifacts.preview')}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
            <circle cx="12" cy="12" r="3"/>
          </svg>
        </button>` : ''}
      </td>
    </tr>
  `;
}

/**
 * 绑定产物行事件（排序重渲染后需重新绑定）
 * @param {HTMLElement} modal - 弹框根节点
 * @param {Array} sortedList - 排序后的产物列表
 */
function bindArtifactRowEvents(modal, sortedList) {
  modal.querySelectorAll('.artifacts-row').forEach(row => {
    const idx = parseInt(row.dataset.idx, 10);
    const artifact = sortedList[idx];
    if (!artifact) return;

    // 单击行：定位文件
    // 防抖延迟：双击文件名会先触发单击事件，若立即定位会在预览前展开工作目录面板，
    // 等待 250ms 让 dblclick 有机会取消 pending 定位
    row.addEventListener('click', (e) => {
      // 点击按钮（操作/复制/下载）不重复触发
      if (e.target.closest('.artifact-action-btn') || e.target.closest('.artifact-copy-btn')) return;
      clearTimeout(pendingLocateTimer);
      pendingLocateTimer = setTimeout(() => {
        pendingLocateTimer = null;
        void locateArtifact(artifact);
      }, 250);
    });

    // 双击文件名：预览文件
    const nameEl = row.querySelector('.artifact-name');
    if (nameEl) {
      nameEl.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        e.preventDefault(); // 阻止文本选中
        // 取消 pending 的单击定位，避免双击预览时先展开工作目录定位文件
        clearTimeout(pendingLocateTimer);
        pendingLocateTimer = null;
        // 不可预览的文件：保留单击的定位行为
        if (!canPreview(artifact.fileName)) return;
        void previewArtifact(artifact);
      });
    }

    // 复制按钮：普通点击复制文件名，Ctrl/Cmd+点击复制文件绝对路径
    const copyBtn = row.querySelector('.artifact-copy-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await copyArtifact(artifact, { copyPath: e.ctrlKey || e.metaKey, btn: copyBtn });
      });
    }

    // 下载按钮
    const dlBtn = row.querySelector('.download-btn');
    if (dlBtn) {
      dlBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        void downloadArtifact(artifact);
      });
    }

    // 定位/预览按钮
    row.querySelectorAll('.locate-btn, .preview-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (btn.classList.contains('locate-btn')) {
          await locateArtifact(artifact);
        } else if (btn.classList.contains('preview-btn')) {
          await previewArtifact(artifact);
        }
      });
    });
  });
}

/**
 * 渲染表格行（按当前排序），并更新表头排序指示器
 */
function renderArtifactRows(modal, artifacts) {
  const sorted = sortArtifacts(artifacts);
  const tbody = modal.querySelector('.artifacts-table tbody');
  tbody.innerHTML = sorted.map((a, i) => buildArtifactRowHtml(a, i)).join('');

  modal.querySelectorAll('.artifacts-table th.sortable').forEach(th => {
    const key = th.dataset.sort;
    th.classList.toggle('sorted-asc', key === artifactsSortKey && artifactsSortDir === 1);
    th.classList.toggle('sorted-desc', key === artifactsSortKey && artifactsSortDir === -1);
  });

  bindArtifactRowEvents(modal, sorted);
}

/**
 * 下载产物（文件走单文件流，目录走 Zip 流），失败时 Toast 提示
 * 供消息产物弹框与会话文件面板共用
 */
export async function downloadArtifact(artifact) {
  if (!artifact || !artifact.path) return;
  let result = null;
  try {
    if (artifact.type === 'directory') {
      result = await downloadFilesStream([artifact.path]);
    } else {
      result = await downloadFileStream(artifact.path);
    }
  } catch (err) {
    result = { success: false, error: err.message };
  }

  if (!result || !result.success) {
    const detail = result && result.error ? `: ${result.error}` : '';
    showToast(t('artifacts.downloadFailed') + detail, 'error');
    return;
  }

  const url = URL.createObjectURL(result.blob);
  const a = document.createElement('a');
  // 目录下载：压缩包以目录名命名（如 myapp → myapp.zip）
  let dlName = result.name || getFileName(artifact.path) || 'workspace.zip';
  if (artifact.type === 'directory') {
    const dirName = getFileName(artifact.path);
    if (dirName) dlName = dirName.replace(/\.zip$/i, '') + '.zip';
  }
  a.href = url;
  a.download = dlName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * 预览产物（不可预览时 Toast 提示），供消息产物弹框与会话文件面板共用
 */
export async function previewArtifact(artifact) {
  if (!artifact || !artifact.path) return;
  if (!canPreview(artifact.fileName || getFileName(artifact.path))) {
    showToast(t('artifacts.previewNotSupported'), 'info');
    return;
  }
  if (modalAbovePopup) elevateWorkspaceAbovePopup();
  try {
    await previewArtifactFile(artifact.path, artifact.fileName || getFileName(artifact.path));
  } catch (err) {
    logger.error('[Artifacts] preview failed:', err);
    showToast(t('artifacts.previewFailed'), 'error');
  }
}

/**
 * 定位产物到工作目录面板，供消息产物弹框与会话文件面板共用
 */
export async function locateArtifact(artifact) {
  if (!artifact || !artifact.path) return;
  closeWorkspacePreview().catch(() => {});
  if (modalAbovePopup) elevateWorkspaceAbovePopup();
  try {
    await locateFileInWorkspace(artifact.path);
  } catch (err) {
    logger.error('[Artifacts] locate failed:', err);
    showToast(t('artifacts.locateFailed'), 'error');
  }
}

/**
 * 复制产物信息：copyPath=false 复制文件名，true 复制工作目录内绝对路径（解析失败回退原路径）
 * @param {Object} artifact
 * @param {{copyPath?: boolean, btn?: HTMLElement|null}} [options]
 */
export async function copyArtifact(artifact, { copyPath = false, btn = null } = {}) {
  if (!artifact || !artifact.path) return;
  const fileName = artifact.fileName || getFileName(artifact.path);
  let text = fileName;
  if (copyPath) {
    const abs = await resolveWorkspaceAbsolutePath(artifact.path);
    text = abs || artifact.path;
  }
  if (btn) {
    copyToClipboard(text, btn);
  } else if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
    } catch { /* 复制失败不弹成功提示 */ return; }
  }
  showToast(copyPath ? t('artifacts.copiedPath') : t('artifacts.copiedName', { name: fileName }), 'success');
}

/**
 * 判断产物路径是否位于工作目录内
 * Agent 安全策略限制 fs 操作只能在工作目录（含白名单）内，
 * 工作目录外的路径 stat 会被 403 拦截，调用方应跳过检查。
 * ~ 前缀按 shell 语义指向家目录：调用方应先通过 expandHomePath 展开为绝对路径
 * （工作目录可能位于家目录下，展开后才能正确判定）；未能展开时视为目录外，
 * 避免被误解析为工作目录相对路径 stat 到不存在的文件被误标已删除；
 * 相对路径视为工作目录内（解析时基于工作目录拼接）；
 * 绝对路径做前缀匹配（Windows 盘符大小写不敏感）
 * @param {string} path - 产物原始路径（已展开 ~/ 为佳）
 * @param {string|null} rootNormalized - 规范化后的工作目录根路径（未知时传 null，不拦截）
 * @returns {boolean}
 */
function isPathInsideWorkspace(path, rootNormalized) {
  if (!rootNormalized) return true; // 工作目录未知 → 不拦截，交由下游兜底
  const norm = normalizePath(path || '');
  if (!norm) return false;
  if (norm.startsWith('~/') || norm === '~') return false; // 未展开的家目录基准 → 目录外
  const isAbs = norm.startsWith('/') || /^[a-zA-Z]:\//.test(norm);
  if (!isAbs) return true; // 相对路径视为工作目录内
  const lower = norm.toLowerCase();
  const rootLower = rootNormalized.toLowerCase();
  return lower === rootLower || lower.startsWith(rootLower + '/');
}

/**
 * 将 ~/ 前缀路径展开为真实绝对路径（家目录由调用方从 Agent 预先获取）
 * 工作目录可能位于家目录下，展开后 ~/ 产物才能被正确判定为工作目录内，
 * 支持定位/预览/下载与存在性检查；家目录未知时保持原样（回退目录外判定）
 * @param {string} path - 产物原始路径
 * @param {string|null} homeDir - Agent 家目录绝对路径
 * @returns {string}
 */
function expandHomePath(path, homeDir) {
  if (!homeDir || !(path === '~' || (path && path.startsWith('~/')))) return path;
  return normalizePath(path === '~' ? homeDir : homeDir + '/' + path.slice(2));
}

/**
 * 刷新弹框头部的产物计数文案
 */
function updateArtifactsModalCount(modal, artifacts) {
  const countEl = modal.querySelector('.artifacts-modal-count');
  if (!countEl) return;
  countEl.textContent = t('artifacts.totalCount', { count: artifacts.length });
}

/**
 * 异步验证并过滤无效产物：移除工作目录外的和文件系统中不存在的
 * 直接原地修改 artifacts 数组（splice），使调用方持有的引用同步更新
 * @param {Array} artifacts - 产物列表（原地修改）
 * @returns {Promise<boolean>} 是否有产物被过滤移除
 */
export async function filterInvalidArtifacts(artifacts) {
  if (!artifacts || artifacts.length === 0) return false;

  let rootNorm = null;
  try {
    const root = await getWorkspaceRoot();
    if (root) rootNorm = normalizePath(root);
  } catch { /* 工作目录未知 → 不过滤目录外（降级保留） */ }

  let homeDir = null;
  try { homeDir = await getHomeDir(); } catch { /* 家目录未知 → 不展开 */ }

  let changed = false;

  // 第一步：过滤工作目录外的产物（不需要 Agent 通信，同步判断）
  if (rootNorm) {
    for (let i = artifacts.length - 1; i >= 0; i--) {
      const a = artifacts[i];
      if (!isPathInsideWorkspace(expandHomePath(a.path, homeDir), rootNorm)) {
        artifacts.splice(i, 1);
        changed = true;
      }
    }
  }

  if (artifacts.length === 0) return changed;

  // 第二步：通过 Agent 批量检查文件是否实际存在，不存在的过滤掉
  // Agent 离线时跳过此步（降级保留所有目录内产物）
  try {
    const pathMap = new Map();
    await Promise.all(artifacts.map(async (a) => {
      let resolved = a.path;
      try {
        const abs = await resolveWorkspaceAbsolutePath(a.path);
        if (abs) resolved = abs;
      } catch { /* 解析失败保留原始路径 */ }
      if (!pathMap.has(resolved)) pathMap.set(resolved, []);
      pathMap.get(resolved).push(a.path);
    }));

    const pathsToCheck = [...pathMap.keys()];
    if (pathsToCheck.length === 0) return changed;

    // 与同批渲染的其他消息合并成一次 IPC
    const results = await checkFilesExistBatched(pathsToCheck);

    if (!results || Object.keys(results).length === 0) return changed;

    // 收集不存在的路径集合
    const nonExistentPaths = new Set();
    for (const [resolved, originals] of pathMap) {
      if (results[resolved] === false) {
        for (const original of originals) nonExistentPaths.add(original);
      }
    }

    // 原地移除不存在的产物
    if (nonExistentPaths.size > 0) {
      for (let i = artifacts.length - 1; i >= 0; i--) {
        if (nonExistentPaths.has(artifacts[i].path)) {
          artifacts.splice(i, 1);
          changed = true;
        }
      }
    }
  } catch {
    // Agent 离线或通信失败 → 降级保留所有目录内产物
  }

  return changed;
}

/**
 * 更新产物按钮的 badge 计数（过滤后同步到消息气泡）
 * 计数为 0 时隐藏按钮
 */
function updateArtifactsBadge(sourceBtn, count) {
  if (!sourceBtn) return;
  const countEl = sourceBtn.querySelector('.artifacts-btn-count');
  if (count > 0) {
    if (countEl) countEl.textContent = count;
    sourceBtn.title = t('artifacts.btnTitle', { count });
    sourceBtn.style.display = '';
  } else {
    // 所有产物均无效 → 隐藏按钮
    sourceBtn.style.display = 'none';
  }
}

/**
 * 产物按钮创建时立即触发的提前验证：
 * 1. 同步预过滤已标记 deleted 的产物（rm 命令追踪）
 * 2. 异步过滤工作目录外的和文件系统中不存在的
 * 3. 过滤完成后更新 badge 计数（全部无效则隐藏按钮）
 *
 * 调用方应在创建按钮前调用 preFilterDeletedArtifacts，
 * 按钮创建后调用本函数触发异步验证。
 * @param {Array} artifacts - 产物列表（原地修改）
 * @param {HTMLElement} btn - 产物按钮元素
 */
export function validateArtifactsAsync(artifacts, btn) {
  if (!artifacts || artifacts.length === 0 || !btn) return;
  filterInvalidArtifacts(artifacts).then(changed => {
    if (changed) updateArtifactsBadge(btn, artifacts.length);
  }).catch(() => { /* Agent 离线等异常 → 降级保留当前 badge */ });
}

/**
 * 同步预过滤：移除提取阶段已标记为 deleted 的产物
 * 在创建按钮前调用，确保 badge 初始计数已排除已删除文件
 * @param {Array} artifacts - 产物列表（原地修改）
 * @returns {number} 过滤后的产物数量
 */
export function preFilterDeletedArtifacts(artifacts) {
  if (!artifacts) return 0;
  for (let i = artifacts.length - 1; i >= 0; i--) {
    if (artifacts[i].deleted) artifacts.splice(i, 1);
  }
  return artifacts.length;
}

/**
 * 显示产物弹框
 * 只展示工作目录下、当前实际存在的有效文件产物。
 * 已删除（rm 追踪）的在打开前即过滤；目录外和不存在的在异步验证后过滤。
 * @param {Array} artifacts - 产物列表（会被原地过滤修改）
 * @param {HTMLElement} [sourceBtn] - 触发弹框的按钮元素（用于更新 badge）
 * @param {{abovePopup?: boolean}} [options] - abovePopup: 从自定义问答浮层触发时提升到浮层之上
 */
export function showArtifactsModal(artifacts, sourceBtn, options = {}) {
  // 如果已有弹框，先移除
  hideArtifactsModal();
  // 记录本次弹框是否来自自定义问答浮层，供定位/预览时决定是否抬高层级
  modalAbovePopup = !!options.abovePopup;

  if (!artifacts) return;

  // 预过滤：移除提取阶段已标记为 deleted 的产物（rm 命令追踪到的删除）
  for (let i = artifacts.length - 1; i >= 0; i--) {
    if (artifacts[i].deleted) artifacts.splice(i, 1);
  }

  if (artifacts.length === 0) {
    updateArtifactsBadge(sourceBtn, 0);
    return;
  }

  // 重置排序状态
  artifactsSortKey = null;
  artifactsSortDir = 1;

  modalOverlay = document.createElement('div');
  modalOverlay.className = 'artifacts-modal-overlay';
  modalOverlay.id = 'artifactsModalOverlay';

  const modal = document.createElement('div');
  modal.className = 'artifacts-modal';

  // Header
  const header = document.createElement('div');
  header.className = 'artifacts-modal-header';
  header.innerHTML = `
    <div class="artifacts-modal-title">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;color:var(--info-500);">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
        <polyline points="14 2 14 8 20 8"/>
        <line x1="12" y1="18" x2="12" y2="12"/>
        <line x1="9" y1="15" x2="15" y2="15"/>
      </svg>
      <span>${t('artifacts.modalTitle')}</span>
      <span class="artifacts-modal-count">${t('artifacts.totalCount', { count: artifacts.length })}</span>
    </div>
    <button class="artifacts-modal-close" id="artifactsModalClose" title="${t('artifacts.closeBtn')}">×</button>
  `;

  // Body - 表格
  const body = document.createElement('div');
  body.className = 'artifacts-modal-body';

  const table = document.createElement('table');
  table.className = 'artifacts-table';
  table.innerHTML = `
    <thead>
      <tr>
        <th class="col-index" title="${t('artifacts.serialCol')}">${t('artifacts.serialCol')}</th>
        <th class="col-file sortable" data-sort="name" title="${t('artifacts.sortHint')}">${t('artifacts.fileCol')}<span class="sort-indicator"></span></th>
        <th class="col-type sortable" data-sort="type" title="${t('artifacts.sortHint')}">${t('artifacts.typeCol')}<span class="sort-indicator"></span></th>
        <th class="col-time sortable" data-sort="time" title="${t('artifacts.sortHint')}">${t('artifacts.timeCol')}<span class="sort-indicator"></span></th>
        <th class="col-action">${t('artifacts.actionCol')}</th>
      </tr>
    </thead>
    <tbody></tbody>
  `;

  body.appendChild(table);

  // Footer
  const footer = document.createElement('div');
  footer.className = 'artifacts-modal-footer';
  const closeBtn = document.createElement('button');
  closeBtn.className = 'artifacts-modal-close-btn';
  closeBtn.textContent = t('artifacts.closeBtn');
  closeBtn.addEventListener('click', hideArtifactsModal);
  footer.appendChild(closeBtn);

  modal.appendChild(header);
  modal.appendChild(body);
  modal.appendChild(footer);
  modalOverlay.appendChild(modal);

  let mountTarget = document.body;
  if (options.abovePopup) {
    // 自定义问答浮层（z-index 10009）高于默认弹框层级：挂在 body 并提升到浮层之上，
    // 不能走下面的嵌入式挂载，否则会被 mainLeft 的裁剪范围挡住
    modalOverlay.classList.add('above-popup-mode');
  } else {
    // 嵌入模式检测：工作目录面板为 embedded 布局时，overlay 挂载到左侧对话区域
    // （mainLeft）内，遮罩仅覆盖对话区，不遮挡右侧嵌入的工作目录区域
    const workspaceContainer = document.getElementById('workspacePanelContainer');
    if (workspaceContainer && workspaceContainer.classList.contains('embedded')) {
      const mainLeft = document.getElementById('mainLeft');
      if (mainLeft) {
        modalOverlay.classList.add('embedded-mode');
        // 确保 mainLeft 作为 absolute 定位的包含块
        mainLeft.style.position = 'relative';
        mountTarget = mainLeft;
      }
    }
  }
  mountTarget.appendChild(modalOverlay);

  // 绑定事件
  // 关闭按钮
  document.getElementById('artifactsModalClose').addEventListener('click', hideArtifactsModal);

  // 注意：点击遮罩区域不关闭弹窗本身（工作目录界面保持可操作）

  // ESC 关闭
  const escHandler = (e) => {
    if (e.key === 'Escape') {
      hideArtifactsModal();
      document.removeEventListener('keydown', escHandler);
    }
  };
  document.addEventListener('keydown', escHandler);

  // 表头排序：点击切换排序，升序/降序交替，再次点击同列反转
  table.querySelectorAll('th.sortable').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (artifactsSortKey === key) {
        artifactsSortDir = -artifactsSortDir;
      } else {
        artifactsSortKey = key;
        artifactsSortDir = 1;
      }
      renderArtifactRows(modal, artifacts);
    });
  });

  // 首次渲染行
  renderArtifactRows(modal, artifacts);

  // 异步验证：过滤工作目录外的和不存在的文件，只保留有效产物
  filterInvalidArtifacts(artifacts).then(changed => {
    if (!changed || !modalOverlay) return;
    if (artifacts.length === 0) {
      // 全部无效 → 展示空状态
      const tbody = modal.querySelector('.artifacts-table tbody');
      if (tbody) tbody.innerHTML = `<tr><td colspan="5" class="artifacts-empty">${t('artifacts.emptyHint')}</td></tr>`;
      updateArtifactsModalCount(modal, artifacts);
    } else {
      updateArtifactsModalCount(modal, artifacts);
      renderArtifactRows(modal, artifacts);
    }
    // 同步更新消息气泡上的 badge 计数
    updateArtifactsBadge(sourceBtn, artifacts.length);
  }).catch(() => { /* Agent 离线等异常 → 静默降级，保留当前展示 */ });
}

/**
 * 隐藏产物弹框
 */
export function hideArtifactsModal() {
  modalAbovePopup = false;
  // 取消 pending 的单击定位（弹窗已关闭，不应再展开工作目录定位）
  if (pendingLocateTimer) {
    clearTimeout(pendingLocateTimer);
    pendingLocateTimer = null;
  }
  if (modalOverlay) {
    modalOverlay.remove();
    modalOverlay = null;
  }
  // 浮层已关闭时恢复轨道默认层级；浮层仍在则保留，方便继续查看预览结果，
  // 待工作目录面板收起后由 observer 自动恢复
  if (!document.querySelector?.('.selection-answer-popup.show')) {
    clearWorkspaceAbovePopup();
  }
  // 关闭弹框不收起工作区面板/预览：工作目录中已打开的文件预览界面保持不变
}
