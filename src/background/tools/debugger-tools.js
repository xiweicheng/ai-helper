// debugger-tools - 基于 Chrome DevTools Protocol 的高级页面调试工具
//
// 单工具 + action 枚举设计：
//   attach/detach/evaluate/input/network/console/screenshot/emulate
// 普通点击/输入/内容提取应优先使用 interact_element、page_content 等常规工具，
// 本工具仅覆盖 content script 无法实现的场景（原生输入、网络抓包、最早时机执行 JS 等）。

export const DEBUG_SCREENSHOT_DESC_ANALYZE = 'capture viewport, full page, or one element by selector; screenshotMode analyze (default)=vision analysis without saving, download=save file (only when user explicitly asks), both=save+analyze.';
export const DEBUG_SCREENSHOT_DESC_DOWNLOAD = 'capture viewport, full page, or one element by selector; the image is downloaded locally.';

export const DEBUGGER_TOOLS = [
  {
    id: 'debug_page',
    category: 'debug_dev',
    execution: 'background',
    parallelizable: false,
    requiresConfirmation: false,
    confirmationActions: ['attach'],
    type: 'function',
    function: {
      name: 'debug_page',
      description: [
        'Advanced page debugging via Chrome DevTools Protocol; use only when normal tools are insufficient: native/canvas input, XHR/fetch request and response bodies, console output/uncaught errors, page-context JS, full-page/element screenshots, or UA/viewport/geolocation/timezone/color-scheme emulation.',
        'For ordinary click/type/scroll/extraction prefer interact_element / page_content.',
        'Flow: MUST call action=attach first (requires user confirmation; a yellow debugger infobar shows until detach), perform actions, then action=detach.',
        'Actions: evaluate=run JS in page main world (async supported); input=native click/type/press/scroll; network=start/collect/stop request capture; console=start/collect/stop console+exception capture; screenshot: ' + DEBUG_SCREENSHOT_DESC_ANALYZE + '; emulate=override UA/viewport/geolocation/timezone/color scheme (target=reset clears all).',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['attach', 'detach', 'evaluate', 'input', 'network', 'console', 'screenshot', 'emulate'],
            description: 'Debugger action to perform. attach is required before any other action.',
          },
          tabId: { type: 'integer', description: 'Target tab ID. Omit to use the active tab.' },

          // ── evaluate ──
          expression: {
            type: 'string',
            description: 'action=evaluate: JavaScript source to run in page context. May return a Promise (it is awaited). Return value is JSON-serialized.',
          },

          // ── input ──
          inputType: {
            type: 'string',
            enum: ['click', 'type', 'press', 'scroll'],
            description: 'action=input: event type. click=mouse click; type=insert text; press=keyboard shortcut; scroll=mouse wheel.',
          },
          selector: {
            type: 'string',
            description: 'CSS selector. action=input click/type: target element (click uses its center point; type focuses it first). action=screenshot: capture only this element box.',
          },
          x: { type: 'integer', description: 'action=input click/scroll: viewport X coordinate in CSS pixels (used when selector omitted).' },
          y: { type: 'integer', description: 'action=input click/scroll: viewport Y coordinate in CSS pixels (used when selector omitted).' },
          text: { type: 'string', description: 'action=input type: text to insert into the focused/target element.' },
          key: {
            type: 'string',
            description: 'action=input press: key name (Enter/Tab/Escape/Backspace/Arrows/F5/Home/End or a single char like "a"); supports Control+/Shift+/Alt+ modifiers. Printable chars type text; Ctrl/Alt/Meta combos are shortcuts; use inputType=type for multi-character input.',
          },
          deltaX: { type: 'number', description: 'action=input scroll: horizontal wheel delta (positive scrolls left). Default 0.' },
          deltaY: { type: 'number', description: 'action=input scroll: vertical wheel delta (positive scrolls down). Default 300.' },

          // ── network ──
          networkMode: {
            type: 'string',
            enum: ['start', 'collect', 'stop'],
            description: 'action=network: start=record; collect=drain and clear buffered entries; stop=stop and drain remaining.',
          },
          filterUrl: { type: 'string', description: 'action=network start: only record requests whose URL contains this substring (e.g. "/api/"). Omit to record all.' },

          // ── console ──
          consoleMode: {
            type: 'string',
            enum: ['start', 'collect', 'stop'],
            description: 'action=console: start=record console output and uncaught exceptions; collect=drain and clear buffered entries; stop=stop and drain remaining.',
          },
          filterText: { type: 'string', description: 'action=console start: only record entries whose text contains this substring (case-insensitive). Omit to record all.' },

          // ── screenshot ──
          screenshotMode: {
            type: 'string',
            enum: ['analyze', 'download', 'both'],
            default: 'analyze',
            description: 'action=screenshot: analyze=vision analysis without saving (default), download=save locally, both=save+analyze; analyze/both require image recognition API.',
          },
          fullPage: { type: 'boolean', description: 'action=screenshot: capture the full scrollable page, not only the viewport. Ignored when selector is provided.' },
          imageFormat: { type: 'string', enum: ['png', 'jpeg'], description: 'action=screenshot: image format (default png).' },
          quality: { type: 'integer', description: 'action=screenshot: JPEG quality 1-100 (jpeg only).' },

          // ── emulate ──
          emulateTarget: {
            type: 'string',
            enum: ['ua', 'viewport', 'geolocation', 'timezone', 'colorScheme', 'reset'],
            description: 'action=emulate: what to override. reset clears ALL emulation overrides.',
          },
          userAgent: { type: 'string', description: 'action=emulate target=ua: custom User-Agent string.' },
          viewportWidth: { type: 'integer', description: 'action=emulate target=viewport: viewport width in CSS pixels.' },
          viewportHeight: { type: 'integer', description: 'action=emulate target=viewport: viewport height in CSS pixels.' },
          deviceScaleFactor: { type: 'number', description: 'action=emulate target=viewport: DPR (default 1).' },
          mobile: { type: 'boolean', description: 'action=emulate target=viewport: enable mobile metrics (touch, fixed viewport).' },
          latitude: { type: 'number', description: 'action=emulate target=geolocation: latitude.' },
          longitude: { type: 'number', description: 'action=emulate target=geolocation: longitude.' },
          timezoneId: { type: 'string', description: 'action=emulate target=timezone: IANA timezone id, e.g. "Asia/Shanghai" or "America/New_York".' },
          colorScheme: { type: 'string', enum: ['dark', 'light'], description: 'action=emulate target=colorScheme: emulate prefers-color-scheme.' },
        },
        required: ['action'],
      },
    },
  },
];
