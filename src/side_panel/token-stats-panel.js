// side_panel/token-stats-panel.js - Token 使用统计面板（Tab 化布局）

import { getSessionTokenSummary, getTokenStatsOverview, getRangeTokenStats, clearAllTokenStats } from '../storage/token-store.js';
import { escapeHtml, showToast } from './utils.js';
import { classifyCallCategory } from '../shared/token-category.js';
import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';

const EXPAND_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>';
const COLLAPSE_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"/></svg>';

registerTranslations('zh', {
  tokenStats: {
    clearConfirmMessage: '确定要清空所有 Token 使用统计吗？此操作不可撤销。',
    loadFailed: '加载失败',
    currentSessionNoData: '当前会话暂无数据',
    totalTokenUsage: '总 Token 消耗',
    apiCallCount: 'API 调用次数',
    contextUsageRate: '上下文使用率（主循环）',
    max: '最大',
    avg: '平均',
    min: '最小',
    totalTokens: '总 Token',
    totalSessions: '总会话数',
    totalApiCalls: '总 API 调用',
    callTypeNonStream: '普通',
    callTypeStream: '流式',
    callTypeReflection: '反思',
    callTypeToolReflection: '工具反思',
    callTypeSubtaskReflection: '子任务反思',
    callTypeContextCompaction: '上下文压缩',
    callTypeGoalEvaluation: '目标评估',
    callTypeExternalTask: '外部任务',
    callTypeReflectionRevise: '反思修正',
    callTypeSessionTitle: '会话标题',
    callTypeFollowup: '下一步建议',
    callTypeCommit: 'Commit 信息',
    callTypeToolPreselect: '工具预筛选',
    callTypeContextSummary: '上下文摘要',
    callTypeVision: '视觉分析',
    callTypeDocImage: '文档图片',
    callTypeAgentBuilder: '助手创建',
    callTypeTodoSplit: '待办拆分',
    callTypePromptWriter: '提示词代写',
    // 新增：Tab 名称
    tabTrend: '趋势',
    tabDistribution: '分布',
    tabGlobal: '全局',
    // 新增：顶部卡片标签
    topCardSessionTokens: '本次 Token',
    topCardSessionCalls: '本次调用',
    topCardContextPeak: '上下文峰值',
    // 新增：sparkline 标签
    sparklineTitle: '最近 20 次调用趋势',
    peak: '峰值',
    cleared: '已清空 Token 统计',
    rangeTrendToday: '今天趋势',
    rangeTrend7d: '近 7 天趋势',
    rangeTrend30d: '近 30 天趋势',
    rangeTrendAll: '全部趋势',
    recentColTime: '时间',
    recentColType: '类型',
    recentColTokens: 'Token',
    recentColContext: '上下文',
    contextRateHint: '上下文使用率',
    showMore: '展开全部',
    collapse: '收起',
    // 新增：分布 Tab
    distPromptVsCompletion: 'Prompt / Completion 占比',
    distPrompt: 'Prompt',
    distCompletion: 'Completion',
    distByModel: '按模型分布',
    distByCallType: '按调用类型分布',
    distNoData: '暂无分布数据',
    // 新增：全局 Tab
    globalSparklineTitle: '最近 30 天趋势',
    globalNoDailyData: '所选范围内暂无数据',
    globalTotalTokens: '总 Token',
    globalTotalSessions: '总会话数',
    globalTotalApiCalls: '总 API 调用',
  },
});
registerTranslations('en', {
  tokenStats: {
    clearConfirmMessage: 'Are you sure you want to clear all Token usage statistics? This action cannot be undone.',
    loadFailed: 'Load failed',
    currentSessionNoData: 'No data for current session',
    totalTokenUsage: 'Total Token Usage',
    apiCallCount: 'API Call Count',
    contextUsageRate: 'Context Usage Rate (Main Loop)',
    max: 'Max',
    avg: 'Avg',
    min: 'Min',
    totalTokens: 'Total Tokens',
    totalSessions: 'Total Sessions',
    totalApiCalls: 'Total API Calls',
    callTypeNonStream: 'Normal',
    callTypeStream: 'Stream',
    callTypeReflection: 'Reflection',
    callTypeToolReflection: 'Tool Reflection',
    callTypeSubtaskReflection: 'Subtask Reflection',
    callTypeContextCompaction: 'Context Compaction',
    callTypeGoalEvaluation: 'Goal Evaluation',
    callTypeExternalTask: 'External Task',
    callTypeReflectionRevise: 'Reflection Revise',
    callTypeSessionTitle: 'Session Title',
    callTypeFollowup: 'Next-step Suggestions',
    callTypeCommit: 'Commit Message',
    callTypeToolPreselect: 'Tool Preselect',
    callTypeContextSummary: 'Context Summary',
    callTypeVision: 'Vision Analysis',
    callTypeDocImage: 'Document Image',
    callTypeAgentBuilder: 'Agent Builder',
    callTypeTodoSplit: 'Todo Split',
    callTypePromptWriter: 'Prompt Writer',
    // New: Tab names
    tabTrend: 'Trend',
    tabDistribution: 'Distribution',
    tabGlobal: 'Global',
    // New: Top card labels
    topCardSessionTokens: 'Session Tokens',
    topCardSessionCalls: 'Session Calls',
    topCardContextPeak: 'Context Peak',
    // New: sparkline label
    sparklineTitle: 'Last 20 Calls Trend',
    peak: 'Peak',
    cleared: 'Token stats cleared',
    rangeTrendToday: 'Today Trend',
    rangeTrend7d: 'Last 7 Days Trend',
    rangeTrend30d: 'Last 30 Days Trend',
    rangeTrendAll: 'All-time Trend',
    recentColTime: 'Time',
    recentColType: 'Type',
    recentColTokens: 'Tokens',
    recentColContext: 'Context',
    contextRateHint: 'Context usage rate',
    showMore: 'Show all',
    collapse: 'Collapse',
    // New: Distribution Tab
    distPromptVsCompletion: 'Prompt / Completion Ratio',
    distPrompt: 'Prompt',
    distCompletion: 'Completion',
    distByModel: 'By Model',
    distByCallType: 'By Call Type',
    distNoData: 'No distribution data',
    // New: Global Tab
    globalSparklineTitle: 'Last 30 Days Trend',
    globalNoDailyData: 'No data in selected range',
    globalTotalTokens: 'Total Tokens',
    globalTotalSessions: 'Total Sessions',
    globalTotalApiCalls: 'Total API Calls',
  },
});

/**
 * 初始化 Token 统计面板
 * @param {function(): string} getActiveSessionId - 获取当前活跃会话 ID
 * @param {function(string, string): Promise<boolean>} showCustomConfirm - 自定义确认弹窗
 */
export function initTokenStatsPanel(getActiveSessionId, showCustomConfirm) {
  const overlay = document.getElementById('tokenStatsOverlay');
  const closeBtn = document.getElementById('tokenStatsClose');
  const refreshBtn = document.getElementById('tokenStatsRefreshBtn');
  const clearBtn = document.getElementById('tokenStatsClearBtn');
  const fullscreenBtn = document.getElementById('tokenStatsFullscreenBtn');
  const tabNav = document.getElementById('tokenStatsTabNav');
  const topCards = document.getElementById('tokenStatsTopCards');
  const modalContainer = overlay ? overlay.querySelector('.modal-container') : null;

  if (!overlay) return;

  // 当前激活的 Tab
  let activeTab = 'trend';
  // 当前全局 Tab 的时间范围：today | 7d | 30d | all（与展示文案语义一致）
  let activeRange = '30d';

  // 最近一次加载的数据缓存：切换 Tab / 全屏 / 窗口尺寸变化时按新尺寸重绘，避免重复查库
  let lastSessionSummary = null;
  let lastRangeStats = null;
  let lastRangeKey = null;
  let recentExpanded = false;
  let resizeRaf = 0;

  function isFullscreen() {
    return !!(modalContainer && modalContainer.classList.contains('fullscreen'));
  }

  function setFullscreen(isFull) {
    if (!modalContainer || !fullscreenBtn) return;
    modalContainer.classList.toggle('fullscreen', isFull);
    fullscreenBtn.innerHTML = isFull ? COLLAPSE_SVG : EXPAND_SVG;
    const label = t(isFull ? 'common.exitFullscreen' : 'common.fullscreen');
    fullscreenBtn.title = label;
    fullscreenBtn.setAttribute('aria-label', label);
    // 布局尺寸变化后按真实像素重绘图表
    requestAnimationFrame(() => redrawCharts());
  }

  function open() {
    overlay.style.display = 'flex';
    loadTokenStats();
  }

  function close() {
    overlay.style.display = 'none';
    setFullscreen(false);
  }

  // 暴露全局 open 函数
  window.openTokenStats = open;

  if (closeBtn) closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  if (refreshBtn) refreshBtn.addEventListener('click', loadTokenStats);
  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      const confirmed = await showCustomConfirm(t('tokenStats.clearConfirmMessage'), t('toolStats.clearTitle'));
      if (!confirmed) return;
      await clearAllTokenStats();
      showToast(t('tokenStats.cleared'), 'success');
      loadTokenStats();
    });
  }

  if (fullscreenBtn) {
    fullscreenBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setFullscreen(!isFullscreen());
    });
  }

  // Tab 切换逻辑
  if (tabNav) {
    tabNav.addEventListener('click', (e) => {
      const btn = e.target.closest('.token-tab-btn');
      if (!btn) return;
      switchTab(btn.dataset.tab);
    });
  }

  function switchTab(tabId) {
    if (!tabId || tabId === activeTab) return;
    activeTab = tabId;

    if (tabNav) {
      tabNav.querySelectorAll('.token-tab-btn').forEach(b => {
        const active = b.dataset.tab === tabId;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
    }
    document.querySelectorAll('.token-tab-content').forEach(content => {
      content.classList.toggle('active', content.id === `tokenTab${tabId.charAt(0).toUpperCase() + tabId.slice(1)}`);
    });

    updateTopCardsVisibility();
    if (tabId === 'trend') {
      redrawSessionChart();
    } else if (tabId === 'global') {
      renderGlobal({ force: false });
    }
  }

  // 全局 Tab 时间范围切换
  const timeRangeBtns = document.querySelectorAll('.token-time-range-btn');
  timeRangeBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const range = btn.dataset.range;
      if (!range || range === activeRange) return;
      activeRange = range;
      timeRangeBtns.forEach(b => {
        const active = b.dataset.range === range;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      renderGlobal({ force: true });
    });
  });

  // 弹窗打开期间窗口尺寸变化（含全屏切换、侧边栏拖拽）时重绘图表
  window.addEventListener('resize', () => {
    if (overlay.style.display === 'none') return;
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => redrawCharts());
  });

  async function loadTokenStats() {
    const sessionId = getActiveSessionId();
    const loading = document.getElementById('tokenStatsLoading');
    const empty = document.getElementById('tokenStatsEmpty');
    const content = document.getElementById('tokenStatsContent');

    loading.style.display = '';
    empty.style.display = 'none';
    content.style.display = 'none';
    if (tabNav) tabNav.style.display = 'none';
    if (topCards) topCards.style.display = 'none';

    lastSessionSummary = null;
    lastRangeStats = null;
    lastRangeKey = null;
    recentExpanded = false;

    try {
      const [sessionSummary, overview] = await Promise.all([
        getSessionTokenSummary(sessionId),
        getTokenStatsOverview()
      ]);

      loading.style.display = 'none';

      const hasData = overview && overview.summary && overview.summary.totalApiCalls > 0;
      if (!hasData) {
        empty.style.display = '';
        return;
      }

      content.style.display = '';
      if (tabNav) tabNav.style.display = 'flex';
      lastSessionSummary = sessionSummary || null;

      // 渲染顶部固定卡片（当前会话级数据，仅在趋势 Tab 展示）
      renderTopCards(sessionSummary);
      updateTopCardsVisibility();

      // 渲染各 Tab 内容
      renderSessionSummary(sessionSummary);
      renderRecentCalls(sessionSummary?.records || []);
      renderDistribution(overview);
      await renderGlobal({ force: true });
    } catch (err) {
      logger.error('[TokenStats] load stats failed:', err);
      loading.style.display = 'none';
      empty.textContent = t('tokenStats.loadFailed');
      empty.style.display = '';
    }
  }

  function updateTopCardsVisibility() {
    if (!topCards) return;
    const show = activeTab === 'trend' && lastSessionSummary && lastSessionSummary.apiCallCount > 0;
    topCards.style.display = show ? '' : 'none';
  }

  // 按当前容器真实尺寸重绘图表（全屏 / 窗口尺寸变化时调用）
  function redrawCharts() {
    if (overlay.style.display === 'none') return;
    redrawSessionChart();
    if (lastRangeStats) {
      drawGlobalSparkline(fillDailyGaps(lastRangeStats.daily, lastRangeKey || activeRange));
    }
  }

  function redrawSessionChart() {
    if (lastSessionSummary && lastSessionSummary.apiCallCount > 0) {
      drawSessionSparkline(lastSessionSummary.records || []);
    }
  }

  // 渲染顶部固定卡片（3 个核心数字）
  function renderTopCards(s) {
    if (!topCards) return;
    if (!s || s.apiCallCount === 0) {
      topCards.innerHTML = '';
      return;
    }

    // 展示封顶 100%，避免出现 101% 这类看起来不合理的数值
    const peakRate = Math.min(Math.max(s.maxContextUsageRate || 0, 0), 1);
    const peakColor = getPressureColor(peakRate);

    topCards.innerHTML = `
      <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px;">
        <div style="background: var(--brand-soft-bg); border-radius: 8px; padding: 10px; text-align: center;" title="${formatFullNumber(s.totalTokens)}">
          <div style="font-size: calc(10px * var(--ui-font-scale, 1)); color: var(--text-tertiary); margin-bottom: 4px;">${t('tokenStats.topCardSessionTokens')}</div>
          <div style="font-size: calc(18px * var(--ui-font-scale, 1)); font-weight: 700; color: var(--text-primary);">${formatNumber(s.totalTokens)}</div>
        </div>
        <div style="background: var(--success-soft-bg); border-radius: 8px; padding: 10px; text-align: center;" title="${formatFullNumber(s.apiCallCount)}">
          <div style="font-size: calc(10px * var(--ui-font-scale, 1)); color: var(--text-tertiary); margin-bottom: 4px;">${t('tokenStats.topCardSessionCalls')}</div>
          <div style="font-size: calc(18px * var(--ui-font-scale, 1)); font-weight: 700; color: var(--text-primary);">${formatFullNumber(s.apiCallCount)}</div>
        </div>
        <div style="background: ${peakColor}15; border-radius: 8px; padding: 10px; text-align: center;" title="${t('tokenStats.contextUsageRate')}">
          <div style="font-size: calc(10px * var(--ui-font-scale, 1)); color: var(--text-tertiary); margin-bottom: 4px;">${t('tokenStats.topCardContextPeak')}</div>
          <div style="font-size: calc(18px * var(--ui-font-scale, 1)); font-weight: 700; color: ${peakColor};">${(peakRate * 100).toFixed(1)}%</div>
        </div>
      </div>`;
  }

  function renderSessionSummary(s) {
    const el = document.getElementById('tokenSessionStats');
    if (!el) return;
    if (!s || s.apiCallCount === 0) {
      el.innerHTML = `<div style="text-align:center;color:var(--text-tertiary);padding:20px;">${t('tokenStats.currentSessionNoData')}</div>`;
      return;
    }

    const totalAll = (s.totalPromptTokens || 0) + (s.totalCompletionTokens || 0);
    const promptPct = totalAll > 0 ? ((s.totalPromptTokens || 0) / totalAll * 100).toFixed(1) : '0.0';
    const completionPct = totalAll > 0 ? ((s.totalCompletionTokens || 0) / totalAll * 100).toFixed(1) : '0.0';

    el.innerHTML = `
      <div style="margin-bottom: 12px;">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px;">
          <span style="font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--text-tertiary);">${t('tokenStats.sparklineTitle')}</span>
          <span id="tokenSessionSparklinePeak" style="font-size: calc(10px * var(--ui-font-scale, 1)); color: var(--text-tertiary);"></span>
        </div>
        <div id="tokenSessionSparkline"></div>
      </div>
      <div style="margin-bottom: 12px;">
        <div style="font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--text-tertiary); margin-bottom: 8px;">${t('tokenStats.contextUsageRate')}</div>
        ${renderRangeBar(s.minContextUsageRate, s.avgContextUsageRate, s.maxContextUsageRate)}
      </div>
      <div style="display: flex; gap: 12px; font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--text-secondary);">
        <span title="${formatFullNumber(s.totalPromptTokens)}">Prompt: ${formatNumber(s.totalPromptTokens)} (${promptPct}%)</span>
        <span title="${formatFullNumber(s.totalCompletionTokens)}">Completion: ${formatNumber(s.totalCompletionTokens)} (${completionPct}%)</span>
      </div>`;

    drawSessionSparkline(s.records || []);
  }

  // 按容器真实像素尺寸绘制会话趋势 sparkline（最近 20 次调用，旧→新），圆点不被拉伸
  function drawSessionSparkline(records) {
    const el = document.getElementById('tokenSessionSparkline');
    if (!el) return;
    const h = isFullscreen() ? 160 : 44;
    const recs = (records || []).slice(0, 20).reverse();
    if (recs.length === 0) {
      el.innerHTML = `<div style="height:${h}px;background:var(--bg-subtle);border-radius:4px;"></div>`;
      return;
    }
    const w = Math.round(el.clientWidth || 0);
    if (w <= 0) return; // 容器当前不可见（处于其他 Tab），切换回来后再绘

    const data = recs.map(r => r.totalTokens || 0);
    const maxVal = Math.max(...data, 1);
    const padX = 5;
    const padTop = 6;
    const padBottom = 4;
    const n = data.length;
    const xAt = (i) => padX + (n === 1 ? (w - padX * 2) / 2 : (i / (n - 1)) * (w - padX * 2));
    const yAt = (val) => h - padBottom - (val / maxVal) * (h - padTop - padBottom);

    const peakEl = document.getElementById('tokenSessionSparklinePeak');
    if (peakEl) peakEl.textContent = `${t('tokenStats.peak')} ${formatNumber(Math.max(...data, 0))}`;

    const tipText = (i) => `${formatRecentCallTime(recs[i].timestamp)} · ${formatFullNumber(data[i])} tokens`;

    let svgBody;
    if (n === 1) {
      const y = yAt(data[0]);
      const barW = 14;
      svgBody = `<rect x="${((w - barW) / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barW}" height="${Math.max(h - padBottom - y, 1).toFixed(1)}" rx="2" fill="#667eea"><title>${tipText(0)}</title></rect>`;
    } else {
      const points = data.map((val, i) => `${xAt(i).toFixed(1)},${yAt(val).toFixed(1)}`).join(' ');
      const area = `${xAt(0).toFixed(1)},${h - padBottom} ${points} ${xAt(n - 1).toFixed(1)},${h - padBottom}`;
      svgBody = `
        <polygon points="${area}" fill="#667eea18"/>
        <polyline points="${points}" fill="none" stroke="#667eea" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
        ${data.map((val, i) => `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(val).toFixed(1)}" r="2.5" fill="#667eea"><title>${tipText(i)}</title></circle>`).join('')}`;
    }

    el.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" style="width:100%;height:${h}px;display:block;background:var(--bg-subtle);border-radius:4px;">
        ${svgBody}
      </svg>`;
  }

  // 渲染区间条（min-avg-max 合并为一根水平条；数值统一放到底部图例，避免标签重叠）
  function renderRangeBar(min, avg, max) {
    const minPct = Math.min(Math.max((min || 0) * 100, 0), 100);
    const avgPct = Math.min(Math.max((avg || 0) * 100, 0), 100);
    const maxPct = Math.min(Math.max((max || 0) * 100, 0), 100);
    // 有占用时最小显示 1%，避免极小占比被四舍五入成 0%
    const labelPct = (pct) => (pct > 0 ? Math.max(1, Math.round(pct)) : 0);
    const color = getPressureColor(max || 0);
    const dot = (left, bg, title) => `<div title="${title}" style="position: absolute; left: ${left}%; top: 50%; transform: translate(-50%, -50%); width: 8px; height: 8px; background: ${bg}; border-radius: 50%; border: 2px solid white;"></div>`;
    const legendDot = (bg) => `<span style="display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: ${bg};"></span>`;

    return `
      <div style="position: relative; height: 18px; background: var(--border-subtle); border-radius: 9px; overflow: visible;">
        <!-- min 到 max 之间的填充 -->
        <div style="position: absolute; left: ${minPct}%; width: ${Math.max(maxPct - minPct, 0)}%; height: 100%; background: ${color}40; border-radius: 9px;"></div>
        ${dot(minPct, 'var(--success-500)', `${t('tokenStats.min')} ${labelPct(minPct)}%`)}
        ${dot(avgPct, 'var(--warning-500)', `${t('tokenStats.avg')} ${labelPct(avgPct)}%`)}
        ${dot(maxPct, color, `${t('tokenStats.max')} ${labelPct(maxPct)}%`)}
      </div>
      <div style="display: flex; justify-content: space-between; margin-top: 6px; font-size: calc(10px * var(--ui-font-scale, 1)); color: var(--text-tertiary);">
        <span style="display: inline-flex; align-items: center; gap: 4px;">${legendDot('var(--success-500)')}${t('tokenStats.min')} ${labelPct(minPct)}%</span>
        <span style="display: inline-flex; align-items: center; gap: 4px;">${legendDot('var(--warning-500)')}${t('tokenStats.avg')} ${labelPct(avgPct)}%</span>
        <span style="display: inline-flex; align-items: center; gap: 4px;">${legendDot(color)}${t('tokenStats.max')} ${labelPct(maxPct)}%</span>
      </div>`;
  }

  // callType 中文/本地化标签映射
  function getCallTypeLabel(callType) {
    const map = {
      'react_loop': 'ReAct',
      'non_stream': t('tokenStats.callTypeNonStream'),
      'stream': t('tokenStats.callTypeStream'),
      'reflection': t('tokenStats.callTypeReflection'),
      'tool_reflection': t('tokenStats.callTypeToolReflection'),
      'subtask_reflection': t('tokenStats.callTypeSubtaskReflection'),
      'reflection_revise': t('tokenStats.callTypeReflectionRevise'),
      'context_compaction': t('tokenStats.callTypeContextCompaction'),
      'goal_evaluation': t('tokenStats.callTypeGoalEvaluation'),
      'external_task': t('tokenStats.callTypeExternalTask'),
      'session_title': t('tokenStats.callTypeSessionTitle'),
      'followup_suggestion': t('tokenStats.callTypeFollowup'),
      'commit_message': t('tokenStats.callTypeCommit'),
      'tool_preselect': t('tokenStats.callTypeToolPreselect'),
      'context_summary': t('tokenStats.callTypeContextSummary'),
      'vision_screenshot': t('tokenStats.callTypeVision'),
      'read_image_vision': t('tokenStats.callTypeVision'),
      'doc_image_describe': t('tokenStats.callTypeDocImage'),
      'agent_builder': t('tokenStats.callTypeAgentBuilder'),
      'todo_split': t('tokenStats.callTypeTodoSplit'),
      'system_prompt_writer': t('tokenStats.callTypePromptWriter'),
      'unknown': '-'
    };
    return map[callType] || callType;
  }

  // ==================== Tab 2：分布 ====================
  // 直接复用加载时一次全表扫描产出的 overview，不再单独查库
  function renderDistribution(overview) {
    const el = document.getElementById('tokenDistributionStats');
    if (!el) return;

    try {
      const summary = overview?.summary;
      const byModel = overview?.byModel || [];
      const byCallType = overview?.byCallType || [];
      const totalPrompt = summary?.totalPromptTokens || 0;
      const totalCompletion = summary?.totalCompletionTokens || 0;

      if (totalPrompt + totalCompletion === 0 && byModel.length === 0) {
        el.innerHTML = `<div style="text-align:center;color:var(--text-tertiary);padding:20px;">${t('tokenStats.distNoData')}</div>`;
        return;
      }

      el.innerHTML = `
        <div style="margin-bottom:16px;">
          <div style="font-size:calc(12px * var(--ui-font-scale, 1));font-weight:600;color:var(--text-secondary);margin-bottom:8px;">${t('tokenStats.distPromptVsCompletion')}</div>
          ${renderStackedBar(totalPrompt, totalCompletion)}
        </div>
        <div style="margin-bottom:16px;">
          <div style="font-size:calc(12px * var(--ui-font-scale, 1));font-weight:600;color:var(--text-secondary);margin-bottom:8px;">${t('tokenStats.distByModel')}</div>
          ${renderHorizontalBars(byModel.map(m => ({ label: m.model, value: m.totalTokens, percentage: m.percentage })), '#667eea')}
        </div>
        <div>
          <div style="font-size:calc(12px * var(--ui-font-scale, 1));font-weight:600;color:var(--text-secondary);margin-bottom:8px;">${t('tokenStats.distByCallType')}</div>
          ${renderHorizontalBars(byCallType.map(c => ({ label: getCallTypeLabel(c.callType), value: c.totalTokens, percentage: c.percentage })), '#10b981')}
        </div>`;
    } catch (err) {
      logger.error('[TokenStats] render distribution failed:', err);
      el.innerHTML = `<div style="text-align:center;color:var(--text-tertiary);padding:20px;">${t('tokenStats.loadFailed')}</div>`;
    }
  }

  // Prompt / Completion 堆叠条
  function renderStackedBar(prompt, completion) {
    const total = prompt + completion;
    if (total === 0) {
      return `<div style="text-align:center;color:var(--text-tertiary);font-size:calc(11px * var(--ui-font-scale, 1));padding:8px;">${t('tokenStats.distNoData')}</div>`;
    }
    const promptPct = (prompt / total) * 100;
    const completionPct = (completion / total) * 100;

    return `
      <div style="display:flex;height:22px;border-radius:6px;overflow:hidden;background:var(--border-subtle);">
        <div style="width:${promptPct}%;background:var(--brand-500);" title="Prompt: ${formatNumber(prompt)}"></div>
        <div style="width:${completionPct}%;background:var(--warning-500);" title="Completion: ${formatNumber(completion)}"></div>
      </div>
      <div style="display:flex;justify-content:space-between;margin-top:6px;font-size:calc(11px * var(--ui-font-scale, 1));">
        <span style="display:flex;align-items:center;gap:4px;color:var(--text-secondary);">
          <span style="width:8px;height:8px;border-radius:2px;background:var(--brand-500);display:inline-block;"></span>
          ${t('tokenStats.distPrompt')} ${formatNumber(prompt)} (${promptPct.toFixed(1)}%)
        </span>
        <span style="display:flex;align-items:center;gap:4px;color:var(--text-secondary);">
          <span style="width:8px;height:8px;border-radius:2px;background:var(--warning-500);display:inline-block;"></span>
          ${t('tokenStats.distCompletion')} ${formatNumber(completion)} (${completionPct.toFixed(1)}%)
        </span>
      </div>`;
  }

  // 水平条形图（按占比降序）
  function renderHorizontalBars(items, color) {
    if (!items || items.length === 0) {
      return `<div style="text-align:center;color:var(--text-tertiary);font-size:calc(11px * var(--ui-font-scale, 1));padding:8px;">${t('tokenStats.distNoData')}</div>`;
    }
    const maxVal = Math.max(...items.map(i => i.value || 0), 1);

    return items.map(item => {
      const barWidth = (item.value / maxVal) * 100;
      return `<div style="margin-bottom:8px;">
        <div style="display:flex;justify-content:space-between;font-size:calc(11px * var(--ui-font-scale, 1));color:var(--text-secondary);margin-bottom:3px;">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:60%;">${escapeHtml(item.label)}</span>
          <span style="color:var(--text-tertiary);">${formatNumber(item.value)} · ${(item.percentage || 0).toFixed(1)}%</span>
        </div>
        <div style="height:8px;background:var(--border-subtle);border-radius:4px;overflow:hidden;">
          <div style="height:100%;width:${barWidth}%;background:${color};border-radius:4px;"></div>
        </div>
      </div>`;
    }).join('');
  }

  // ==================== Tab 3：全局 ====================
  const RANGE_TITLE_KEYS = {
    today: 'tokenStats.rangeTrendToday',
    '7d': 'tokenStats.rangeTrend7d',
    '30d': 'tokenStats.rangeTrend30d',
    all: 'tokenStats.rangeTrendAll'
  };

  // 各范围起点（按本地自然日对齐，保证汇总卡片与按天趋势使用同一时间范围）
  function getRangeBounds(range) {
    const now = new Date();
    const end = now.toISOString();
    let startDate;
    if (range === 'today') {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    } else if (range === '7d') {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    } else if (range === '30d') {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
    } else {
      startDate = new Date(0);
    }
    return { start: startDate.toISOString(), end };
  }

  // 补齐无数据的日期为 0，让趋势图横轴是连续的自然日
  function fillDailyGaps(daily, range) {
    if (range === 'all') return daily || [];
    const map = new Map((daily || []).map(d => [d.date, d]));
    const count = range === 'today' ? 1 : range === '7d' ? 7 : 30;
    const now = new Date();
    const result = [];
    for (let i = count - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      result.push(map.get(key) || { date: key, totalTokens: 0, apiCalls: 0 });
    }
    return result;
  }

  async function renderGlobal({ force = true } = {}) {
    const titleEl = document.getElementById('tokenGlobalSparklineTitle');
    const sparklineEl = document.getElementById('tokenGlobalSparkline');
    const statsEl = document.getElementById('tokenOverallStats');
    if (!sparklineEl || !statsEl) return;

    if (titleEl) titleEl.textContent = t(RANGE_TITLE_KEYS[activeRange] || RANGE_TITLE_KEYS['30d']);

    try {
      if (force || !lastRangeStats || lastRangeKey !== activeRange) {
        const requestedRange = activeRange;
        const { start, end } = getRangeBounds(requestedRange);
        const stats = await getRangeTokenStats(start, end);
        // 异步返回前范围已切换：丢弃过期结果，避免覆盖当前范围
        if (requestedRange !== activeRange) return;
        lastRangeStats = stats || { summary: null, daily: [] };
        lastRangeKey = requestedRange;
      }

      const currentRange = lastRangeKey || activeRange;
      drawGlobalSparkline(fillDailyGaps(lastRangeStats.daily, currentRange));

      const rangeSummary = lastRangeStats.summary;
      if (!rangeSummary || rangeSummary.totalApiCalls === 0) {
        // 空态由上方趋势图统一提示，这里清空避免重复展示
        statsEl.innerHTML = '';
        return;
      }
      statsEl.innerHTML = `
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;">
          <div style="background:var(--warning-soft-bg);border-radius:8px;padding:10px;text-align:center;" title="${formatFullNumber(rangeSummary.totalTokens)}">
            <div style="font-size:calc(10px * var(--ui-font-scale, 1));color:var(--text-tertiary);">${t('tokenStats.globalTotalTokens')}</div>
            <div style="font-size:calc(16px * var(--ui-font-scale, 1));font-weight:700;color:var(--text-primary);">${formatNumber(rangeSummary.totalTokens)}</div>
          </div>
          <div style="background:var(--info-soft-bg);border-radius:8px;padding:10px;text-align:center;" title="${formatFullNumber(rangeSummary.totalSessions)}">
            <div style="font-size:calc(10px * var(--ui-font-scale, 1));color:var(--text-tertiary);">${t('tokenStats.globalTotalSessions')}</div>
            <div style="font-size:calc(16px * var(--ui-font-scale, 1));font-weight:700;color:var(--text-primary);">${formatFullNumber(rangeSummary.totalSessions)}</div>
          </div>
          <div style="background:var(--danger-soft-bg);border-radius:8px;padding:10px;text-align:center;" title="${formatFullNumber(rangeSummary.totalApiCalls)}">
            <div style="font-size:calc(10px * var(--ui-font-scale, 1));color:var(--text-tertiary);">${t('tokenStats.globalTotalApiCalls')}</div>
            <div style="font-size:calc(16px * var(--ui-font-scale, 1));font-weight:700;color:var(--text-primary);">${formatFullNumber(rangeSummary.totalApiCalls)}</div>
          </div>
        </div>`;
    } catch (err) {
      logger.error('[TokenStats] render global failed:', err);
      statsEl.innerHTML = `<div style="text-align:center;color:var(--text-tertiary);padding:16px;font-size:calc(12px * var(--ui-font-scale, 1));">${t('tokenStats.loadFailed')}</div>`;
    }
  }

  // 每日趋势面积图：按容器真实像素尺寸绘制，横轴标注起止日期
  function drawGlobalSparkline(daily) {
    const el = document.getElementById('tokenGlobalSparkline');
    if (!el) return;
    const peakEl = document.getElementById('tokenGlobalSparklinePeak');
    if (!daily || daily.length === 0) {
      if (peakEl) peakEl.textContent = '';
      el.innerHTML = `<div style="height:100%;min-height:80px;background:var(--bg-subtle);border-radius:4px;display:flex;align-items:center;justify-content:center;color:var(--text-tertiary);font-size:calc(11px * var(--ui-font-scale, 1));">${t('tokenStats.globalNoDailyData')}</div>`;
      return;
    }
    const w = Math.round(el.clientWidth || 0);
    const h = Math.round(el.clientHeight || 0);
    if (w <= 0 || h <= 0) return; // 容器不可见（处于其他 Tab），切换过来后再绘

    const data = daily.map(d => d.totalTokens || 0);
    const rawMax = Math.max(...data, 0);
    const maxVal = Math.max(rawMax, 1);
    if (peakEl) peakEl.textContent = `${t('tokenStats.peak')} ${formatNumber(rawMax)}`;

    const padX = 6;
    const padTop = 8;
    const padBottom = 16;
    const n = data.length;
    const xAt = (i) => padX + (n === 1 ? (w - padX * 2) / 2 : (i / (n - 1)) * (w - padX * 2));
    const yAt = (val) => h - padBottom - (val / maxVal) * (h - padTop - padBottom);
    const dateLabel = (dateStr) => dateStr.slice(5); // MM-DD

    let svgBody;
    if (n === 1) {
      const y = yAt(data[0]);
      const barW = Math.min(28, Math.max(16, w * 0.08));
      svgBody = `<rect x="${((w - barW) / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barW}" height="${Math.max(h - padBottom - y, 1).toFixed(1)}" rx="2" fill="#667eea"><title>${daily[0].date}: ${formatFullNumber(data[0])} tokens / ${daily[0].apiCalls} calls</title></rect>`;
    } else {
      const linePoints = data.map((val, i) => `${xAt(i).toFixed(1)},${yAt(val).toFixed(1)}`).join(' ');
      const areaPoints = `${xAt(0).toFixed(1)},${h - padBottom} ${linePoints} ${xAt(n - 1).toFixed(1)},${h - padBottom}`;
      const showDots = n <= 31; // 点数过多时只画线，避免圆点糊成一片
      svgBody = `
        <polygon points="${areaPoints}" fill="#667eea18"/>
        <polyline points="${linePoints}" fill="none" stroke="#667eea" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
        ${showDots ? data.map((val, i) => `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(val).toFixed(1)}" r="2.5" fill="#667eea"><title>${daily[i].date}: ${formatFullNumber(val)} tokens / ${daily[i].apiCalls} calls</title></circle>`).join('') : ''}`;
    }

    // 横轴日期标注：首 / 中 / 尾
    const labelStyle = 'fill: var(--text-tertiary); font-size: calc(10px * var(--ui-font-scale, 1));';
    const labels = [];
    if (n === 1) {
      labels.push(`<text x="${(w / 2).toFixed(1)}" y="${h - 4}" text-anchor="middle" style="${labelStyle}">${dateLabel(daily[0].date)}</text>`);
    } else {
      labels.push(`<text x="${padX}" y="${h - 4}" text-anchor="start" style="${labelStyle}">${dateLabel(daily[0].date)}</text>`);
      labels.push(`<text x="${w - padX}" y="${h - 4}" text-anchor="end" style="${labelStyle}">${dateLabel(daily[n - 1].date)}</text>`);
      if (n >= 5) {
        const mid = Math.floor((n - 1) / 2);
        labels.push(`<text x="${xAt(mid).toFixed(1)}" y="${h - 4}" text-anchor="middle" style="${labelStyle}">${dateLabel(daily[mid].date)}</text>`);
      }
    }

    el.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" style="width:100%;height:100%;display:block;background:var(--bg-subtle);border-radius:4px;">
        ${svgBody}
        ${labels.join('')}
      </svg>`;
  }

  // 近期调用时间：今天显示 HH:mm:ss，更早显示 MM-DD HH:mm
  function formatRecentCallTime(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    const now = new Date();
    const sameDay = d.getFullYear() === now.getFullYear()
      && d.getMonth() === now.getMonth()
      && d.getDate() === now.getDate();
    if (sameDay) return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function renderRecentCalls(records) {
    const el = document.getElementById('tokenRecentCalls');
    if (!el) return;
    if (!records || records.length === 0) {
      el.innerHTML = '';
      return;
    }

    const visible = recentExpanded ? records : records.slice(0, 10);
    // 计算最大值用于微型柱条
    const maxTokens = Math.max(...visible.map(r => r.totalTokens || 0), 1);

    const headHtml = `<div style="display:flex;align-items:center;gap:6px;padding:0 0 4px;font-size:calc(10px * var(--ui-font-scale, 1));color:var(--text-tertiary);border-bottom:1px solid var(--border-subtle);">
      <span style="width:20px;">#</span>
      <span style="width:40px;flex-shrink:0;"></span>
      <span style="width:68px;">${t('tokenStats.recentColTime')}</span>
      <span style="flex:1;">${t('tokenStats.recentColType')}</span>
      <span>${t('tokenStats.recentColTokens')}</span>
      <span style="width:38px;text-align:right;">${t('tokenStats.recentColContext')}</span>
    </div>`;

    const rowsHtml = visible.map((r, i) => {
      const time = formatRecentCallTime(r.timestamp);
      const typeLabel = getCallTypeLabel(r.callType);
      // 兼容早期无 category 字段的历史记录
      const category = r.category === 'main' || r.category === 'aux'
        ? r.category
        : classifyCallCategory(r.callType, r.sessionId);
      const isAux = category === 'aux';
      const barWidth = ((r.totalTokens || 0) / maxTokens) * 100;
      const barColor = isAux ? '#94a3b8' : getPressureColor(r.contextUsageRate || 0);
      const rate = Math.min(Math.max(r.contextUsageRate || 0, 0), 1);
      const rateColor = isAux ? 'var(--text-tertiary)' : getPressureColor(rate);
      const badgeStyle = isAux
        ? 'background:var(--bg-subtle);color:var(--text-tertiary);'
        : 'background:var(--brand-soft-bg);color:var(--brand-500);';

      return `<div style="display:flex;align-items:center;gap:6px;padding:5px 0;border-bottom:1px solid var(--bg-subtle);font-size:calc(11px * var(--ui-font-scale, 1));">
        <span style="color:var(--text-tertiary);width:20px;">#${i + 1}</span>
        <div style="width:40px;height:12px;background:var(--border-subtle);border-radius:2px;overflow:hidden;flex-shrink:0;">
          <div style="height:100%;width:${barWidth}%;background:${barColor};"></div>
        </div>
        <span style="color:var(--text-secondary);width:68px;font-size:calc(10px * var(--ui-font-scale, 1));white-space:nowrap;">${time}</span>
        <span title="${escapeHtml(typeLabel)}" style="${badgeStyle}flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:1px 5px;border-radius:3px;font-size:calc(10px * var(--ui-font-scale, 1));">${escapeHtml(typeLabel)}</span>
        <span style="font-weight:500;color:var(--text-primary);" title="${formatFullNumber(r.totalTokens)}">${formatNumber(r.totalTokens)}</span>
        <span style="color:${rateColor};font-size:calc(10px * var(--ui-font-scale, 1));font-weight:500;width:38px;text-align:right;" title="${t('tokenStats.contextRateHint')}">${isAux ? '—' : (rate * 100).toFixed(1) + '%'}</span>
      </div>`;
    }).join('');

    const toggleHtml = records.length > 10
      ? `<button type="button" class="token-recent-toggle" style="margin-top:8px;width:100%;padding:4px 0;border:none;border-radius:4px;background:var(--bg-subtle);color:var(--text-secondary);font-size:calc(11px * var(--ui-font-scale, 1));cursor:pointer;">${recentExpanded ? t('tokenStats.collapse') : `${t('tokenStats.showMore')} (${records.length})`}</button>`
      : '';

    el.innerHTML = headHtml + rowsHtml + toggleHtml;

    const toggleBtn = el.querySelector('.token-recent-toggle');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        recentExpanded = !recentExpanded;
        renderRecentCalls(records);
      });
    }
  }

  function formatNumber(n) {
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
    return String(n);
  }

  function formatFullNumber(n) {
    return Number(n || 0).toLocaleString('en-US');
  }

  // 上下文使用率压力分级配色：< 50% 安全(绿)，50-80% 警告(橙)，>= 80% 危险(红)
  function getPressureColor(rate) {
    if (rate >= 0.8) return '#ef4444';
    if (rate >= 0.5) return '#f59e0b';
    return '#10b981';
  }
}
