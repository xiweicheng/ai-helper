// media-tools - media output + debug dev tool definitions

export const MEDIA_TOOLS = [
  {
    id: 'notify',
    category: 'media_output',
    execution: 'background',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'notify',
      description: 'Show notification',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          message: { type: 'string' },
          icon: { type: 'string', description: 'Optional notification icon: a PNG/JPG path inside the extension (e.g. "icons/icon128.png") or a self-contained "data:image/..." URL. Remote URLs (http/https), file:/blob: and SVG are not allowed; omit to use the default icon.' },
          silent: { type: 'boolean' },
          requireInteraction: { type: 'boolean' },
          playSound: { type: 'boolean' },
          soundType: { type: 'string', enum: ['default', 'success', 'warning', 'error'] }
        },
        required: ['title', 'message']
      }
    }
  },
  {
    id: 'clipboard',
    category: 'media_output',
    execution: 'background',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'clipboard',
      description: 'Clipboard operations. copy: write text to clipboard (requires text); paste: paste from clipboard; get_selected: get currently selected text on page',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['copy', 'paste', 'get_selected'], description: 'copy: write text; paste: paste clipboard; get_selected: get page selection' },
          text: { type: 'string', description: 'Required for copy' },
          format: { type: 'string', enum: ['text', 'html'], description: 'for get_selected' }
        },
        required: ['action']
      }
    }
  },
  {
    id: 'download_file',
    category: 'media_output',
    execution: 'background',
    parallelizable: false,
    parallelizableActions: ['list', 'status'],
    requiresConfirmation: false,
    confirmationActions: ['start'],
    type: 'function',
    function: {
      name: 'download_file',
      description: 'Manage browser downloads. start: start a new download (requires url; optional filename, saveAs); list: list recent downloads (optional state, query, limit); status: inspect one download by downloadId; cancel: cancel an in-progress download by downloadId.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['start', 'list', 'status', 'cancel'],
            description: 'start: start a new download; list: list recent downloads; status: get one download by downloadId; cancel: cancel an in-progress download by downloadId'
          },
          url: { type: 'string', description: 'Required for start: URL to download (http/https or data URL)' },
          filename: { type: 'string', description: 'Optional for start: suggested file name; omit to derive from the URL' },
          saveAs: { type: 'boolean', description: 'For start: show the Save As dialog (default true). Set false to download directly to the default Downloads folder.' },
          downloadId: { type: 'integer', description: 'Required for status/cancel: download id returned by start or list' },
          state: { type: 'string', enum: ['in_progress', 'complete', 'interrupted'], description: 'For list: filter by download state' },
          query: { type: 'string', description: 'For list: only include downloads whose filename or URL contains this substring (case-insensitive)' },
          limit: { type: 'integer', minimum: 1, maximum: 100, description: 'For list: max entries to return (default 20)' }
        },
        required: ['action']
      }
    }
  },
  {
    id: 'qrcode',
    category: 'media_output',
    execution: 'content_script',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'qrcode',
      description: 'Generate QR code',
      parameters: {
        type: 'object',
        properties: {
          content: { type: 'string', description: 'Text/URL to encode; omit to encode the current page URL' },
          size: { type: 'integer' },
          errorCorrection: { type: 'string', enum: ['L', 'M', 'Q', 'H'] },
          showImage: { type: 'boolean' }
        }
      }
    }
  },
  {
    id: 'capture_page',
    category: 'media_output',
    execution: 'background',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'capture_page',
      description: 'Capture page screenshot. analyze (default, recommended): send the screenshot directly to the vision model for analysis without saving a file; download: save image locally (use only when the user explicitly asks to save the image); both: download + analyze',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['analyze', 'download', 'both'], default: 'analyze', description: 'analyze (default): send to vision model for analysis without saving a file; download: save locally; both: download + analyze' },
          tabId: { type: 'integer', description: 'Required for analyze/both' },
          format: { type: 'string', enum: ['jpeg', 'png'] },
          quality: { type: 'integer' },
          visionMaxDim: { type: 'integer', minimum: 512, maximum: 2048, description: 'Max dimension (px) of image for vision analysis' },
          visionQuality: { type: 'integer', minimum: 30, maximum: 95, description: 'JPEG quality of image for vision analysis' }
        },
        required: ['action']
      }
    }
  },
  {
    id: 'inject_css',
    category: 'debug_dev',
    execution: 'content_script',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'inject_css',
      description: 'Modify page appearance. injectMode: style=insert stylesheet (requires css); inline=apply css to elements matching targetSelector (requires css+targetSelector); highlight=visually highlight texts matching text on the page (requires text, optional color, default yellow)',
      parameters: {
        type: 'object',
        properties: {
          css: { type: 'string', description: 'Required for style/inline modes' },
          targetSelector: { type: 'string', description: 'Required for inline mode' },
          injectMode: { type: 'string', enum: ['style', 'inline', 'highlight'], description: 'style: insert <style> tag; inline: apply to elements matching targetSelector; highlight: mark matched texts visually (does not modify structure)' },
          text: { type: 'string', description: 'Required for highlight mode: text to highlight' },
          color: { type: 'string', description: 'highlight only: highlight color, default yellow' }
        },
        required: ['injectMode']
      }
    }
  },
];
