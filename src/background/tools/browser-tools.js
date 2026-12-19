// browser-tools - page interaction + form operation + content extraction tool definitions

export const BROWSER_TOOLS = [
  {
    id: 'interact_element',
    category: 'page_interaction',
    execution: 'content_script',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'interact_element',
      description: 'Interact with a page element. Locate via ref (recommended, from query_elements), text, or CSS selector. action=click/hover/type; type enters text into an input field (requires value, optional clear/submit)',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['click', 'hover', 'type'] },
          tabId: { type: 'integer', description: 'Omit to use active tab' },
          ref: { type: 'integer', description: 'Index returned by query_elements (recommended); valid only for the latest snapshot, re-query after page changes' },
          value: { type: 'string', description: 'Text to enter into the field (required for action=type)' },
          clear: { type: 'boolean', description: 'Clear existing value before typing (action=type)' },
          submit: { type: 'boolean', description: 'Press Enter after typing (action=type)' },
          text: { type: 'string', description: 'Match element by text (e.g. "Login"), click on first match' },
          tag: { type: 'string', description: 'Restrict tag with text, e.g. button/a' },
          selector: { type: 'string', description: 'CSS selector (used when neither ref nor text provided); avoid long nth-child chains' },
          waitTime: {
            type: 'integer',
            minimum: 200,
            maximum: 5000,
            description: 'Minimum wait in milliseconds after the action, giving the page time to react (default 300, range 200-5000; out-of-range values are clamped). Must not exceed timeout'
          },
          timeout: {
            type: 'integer',
            minimum: 200,
            maximum: 30000,
            description: 'Upper bound in milliseconds for the post-action auto-wait, covering both waitTime and DOM/URL settle detection (default 2000, range 200-30000; out-of-range values are clamped). This is a settle budget, not a request timeout'
          }
        },
        required: ['action']
      }
    }
  },
  {
    id: 'scroll_to',
    category: 'page_interaction',
    execution: 'content_script',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'scroll_to',
      description: 'Scroll page to a target. Use scroll_collect for infinite scroll collection',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: 'Omit to use active tab' },
          target: { type: 'string', enum: ['selector', 'top', 'bottom', 'coordinates', 'text'], description: 'Scroll target type; selector→requires selector, coordinates→requires x/y, text→requires text' },
          selector: { type: 'string' },
          text: { type: 'string', description: 'When target=text, scroll to element containing this text' },
          x: { type: 'integer' },
          y: { type: 'integer' },
          align: { type: 'string', enum: ['start', 'center', 'end', 'nearest'] },
          behavior: { type: 'string', enum: ['smooth', 'auto'] },
          maxScrolls: { type: 'integer', description: 'When target=text, max scroll attempts (default 20)' },
          pauseMs: { type: 'integer', description: 'When target=text, wait ms after each scroll (default 500)' }
        },
        required: []
      }
    }
  },
  {
    id: 'wait_element',
    category: 'page_interaction',
    execution: 'content_script',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'wait_element',
      description: 'Wait for an element to appear/disappear/become visible/hidden. For page navigation, use wait_navigation',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: 'Omit to use active tab' },
          selector: { type: 'string' },
          state: { type: 'string', enum: ['appeared', 'disappeared', 'visible', 'hidden'] },
          timeout: {
            type: 'integer',
            minimum: 200,
            maximum: 60000,
            description: 'How long to keep polling in milliseconds (default 10000, range 200-60000; out-of-range values are clamped). Polling interval is 100ms, so values below ~200 are pointless'
          }
        },
        required: ['selector']
      }
    }
  },
  {
    // drag_drop 已删除：合成 DragEvent 受 dataTransfer 只读限制多数页面无法生效，
    // 且是模型误调用热点（循环检测器曾为其写专用 case）；旧 ID 由 TOOL_NAME_MIGRATION 迁移
    id: 'wait_navigation',
    category: 'page_interaction',
    execution: 'background',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'wait_navigation',
      description: 'Wait for navigation',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: 'Omit to use active tab' },
          timeout: {
            type: 'integer',
            minimum: 1000,
            maximum: 120000,
            description: 'How long to wait for the navigation to reach the requested state, in milliseconds (default 30000, range 1000-120000; out-of-range values are clamped)'
          },
          waitUntil: { type: 'string', enum: ['load', 'domcontentloaded', 'networkidle'] }
        },
        required: []
      }
    }
  },
  {
    id: 'handle_dialog',
    category: 'page_interaction',
    execution: 'background',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'handle_dialog',
      description: 'Handle page dialogs (alert/confirm/prompt). Use BEFORE an action that triggers a dialog. accept=auto-confirm, dismiss=auto-cancel, restore=revert to native behavior',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: 'Omit to use active tab' },
          action: { type: 'string', enum: ['accept', 'dismiss', 'restore'], description: 'accept: auto-OK/Allow; dismiss: auto-Cancel/Block; restore: revert to native dialogs' }
        },
        required: ['action']
      }
    }
  },
  {
    id: 'fill_form',
    category: 'form_operation',
    execution: 'content_script',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'fill_form',
      description: 'Fill multiple form fields at once. For single-field input on React/Vue apps (controlled components), prefer keyboard_input',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: 'Omit to use active tab' },
          fields: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                ref: { type: 'integer', description: 'ref from query_elements; takes priority over selector' },
                selector: { type: 'string', description: 'CSS selector (alternative to ref)' },
                value: { type: 'string' },
                fieldType: { type: 'string', enum: ['text', 'select', 'checkbox', 'radio', 'contenteditable'] }
              },
              required: ['value']
            }
          },
          waitTime: { type: 'integer', description: 'Wait after filling, in milliseconds' }
        },
        required: ['fields']
      }
    }
  },
  {
    id: 'keyboard_input',
    category: 'form_operation',
    execution: 'content_script',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'keyboard_input',
      description: 'Type text or dispatch a key event into the focused element. Bypasses React/Vue controlled components. text=type into field, key=single key like Enter/Escape',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: 'Omit to use active tab' },
          key: { type: 'string', description: 'Single key to dispatch, e.g. Enter/Escape/Tab. Provide at least one of key or text' },
          text: { type: 'string', description: 'Text to type into the focused element. Provide at least one of key or text' },
          ctrlKey: { type: 'boolean' },
          shiftKey: { type: 'boolean' },
          altKey: { type: 'boolean' }
        },
        required: []
      }
    }
  },
  {
    id: 'file_upload',
    category: 'form_operation',
    execution: 'content_script',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'file_upload',
      description: 'Upload file',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: 'Omit to use active tab' },
          selector: { type: 'string' },
          fileName: { type: 'string' },
          fileContent: { type: 'string', description: 'File content (base64)' },
          fileType: { type: 'string', description: 'MIME type, e.g. image/png' }
        },
        required: ['selector', 'fileName', 'fileContent']
      }
    }
  },
  {
    id: 'select_dropdown',
    category: 'form_operation',
    execution: 'content_script',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'select_dropdown',
      description: 'Dropdown selection (also supports custom components; trigger can use ref instead of triggerSelector)',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: 'Omit to use active tab' },
          ref: { type: 'integer', description: 'Index returned by query_elements (takes precedence over triggerSelector)' },
          triggerSelector: { type: 'string' },
          optionText: { type: 'string' },
          optionSelector: { type: 'string' },
          timeout: {
            type: 'integer',
            minimum: 200,
            maximum: 60000,
            description: 'How long to wait for the option list to appear, in milliseconds (default 5000, range 200-60000; out-of-range values are clamped). Custom widgets often need a few hundred ms to render'
          }
        },
        required: ['optionText']
      }
    }
  },
  {
    id: 'page_content',
    category: 'content_extraction',
    execution: 'background',
    parallelizable: true,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'page_content',
      description: 'Get page text or HTML content. For structured data (tables/links/images), use extract_data. For interactive elements, use query_elements',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: 'Omit to use active tab' },
          format: { type: 'string', enum: ['text', 'html'] },
          selector: { type: 'string' },
          maxLength: { type: 'integer', description: 'Maximum characters of content to return' }
        },
        required: []
      }
    }
  },
  {
    id: 'extract_data',
    category: 'content_extraction',
    execution: 'background',
    parallelizable: true,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'extract_data',
      description: 'Extract structured data from the page: tables, metadata, links, forms, or images. Use page_content for raw text and query_elements for interactive elements',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: 'Omit to use active tab' },
          dataType: { type: 'string', enum: ['table', 'metadata', 'links', 'forms', 'images'], description: 'table→HTML tables, metadata→meta/SEO tags, links→hyperlinks, forms→form elements, images→image elements' },
          selector: { type: 'string' },
          filterType: { type: 'string', enum: ['all', 'internal', 'external'], description: 'links only: filter by link target' },
          includeHeaders: { type: 'boolean', description: 'table only: include header row' },
          format: { type: 'string', enum: ['json', 'markdown'], description: 'table only: output format' },
          includeImages: { type: 'boolean', description: 'links only: include images as links' },
          minWidth: { type: 'integer', description: 'images only: min width filter' },
          minHeight: { type: 'integer', description: 'images only: min height filter' },
          maxResults: { type: 'integer' }
        },
        required: ['dataType']
      }
    }
  },
  {
    id: 'query_elements',
    category: 'content_extraction',
    execution: 'background',
    parallelizable: true,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'query_elements',
      description: 'Query interactive elements and return a tree-formatted snapshot with [ref N] numbers for interact_element/fill_form. Recommended as the primary element locating method. Open overlays (dialogs/menus/popups) are lifted to the top under [Open overlays]. Visible iframes are included as [frame #N] blocks and their refs are valid globally; set frames to "none" to query only the top frame. ref numbers are stable for the same element while the page state is unchanged - re-query after the page changes. Results include hasMore: fetch the next page with page=N; use filterByText when a page is truncated',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: 'Omit to use active tab' },
          filterByText: { type: 'string', description: 'Only include elements whose text matches (case-insensitive)' },
          elementTypes: {
            type: 'array',
            items: { type: 'string', enum: ['button', 'a', 'input', 'select', 'textarea', 'checkbox', 'radio', 'tab', 'menuitem', 'option', 'link'] }
          },
          page: { type: 'integer', description: '1-based page number (default 1); use with hasMore to fetch the next page' },
          maxResults: { type: 'integer', description: 'Page size: max elements per page (default 100)' },
          maxChars: { type: 'integer', description: 'Character budget per page (default 6000)' },
          countOnly: { type: 'boolean' },
          frames: { type: 'string', enum: ['auto', 'none'], description: 'auto (default): include visible iframes as [frame #N] blocks; none: only the top frame' }
        },
        required: []
      }
    }
  },
  {
    id: 'search_in_page',
    category: 'content_extraction',
    execution: 'content_script',
    parallelizable: true,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'search_in_page',
      description: 'Search text or regex within the current page and return matching snippets with context; set highlight=true to mark matches. Use page_content for full page text; use web_search for the public web',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: 'Omit to use active tab' },
          query: { type: 'string' },
          mode: { type: 'string', enum: ['plain', 'regex'] },
          caseSensitive: { type: 'boolean' },
          contextLength: { type: 'integer', description: 'Characters of surrounding context returned per match' },
          maxResults: { type: 'integer' },
          highlight: { type: 'boolean' }
        },
        required: ['query']
      }
    }
  },
  {
    id: 'iframe_content',
    category: 'content_extraction',
    execution: 'content_script',
    parallelizable: true,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'iframe_content',
      description: 'Read text content inside an iframe embedded in the page. Use query_elements for an interactive snapshot that includes visible iframes',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: 'Omit to use active tab' },
          selector: { type: 'string' },
          includeNested: { type: 'boolean' },
          maxLength: { type: 'integer', description: 'Maximum characters of iframe content to return' }
        },
        required: []
      }
    }
  },
  {
    id: 'scroll_collect',
    category: 'content_extraction',
    execution: 'content_script',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'scroll_collect',
      description: 'Scroll page and collect content incrementally. Use for infinite scroll or lazy-loaded pages',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: 'Omit to use active tab' },
          scrollPixels: { type: 'integer', description: 'Pixels to scroll each step' },
          maxScrolls: { type: 'integer' },
          pauseMs: { type: 'integer', description: 'Wait after each scroll, in milliseconds' },
          selector: { type: 'string' }
        },
        required: []
      }
    }
  },
  {
    id: 'read_image',
    category: 'content_extraction',
    execution: 'background',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'read_image',
      description: 'Deep-read ONE image and return the vision model text analysis. Choose exactly one source based on WHERE the image lives, and never mix them: (1) An image already in THIS CHAT — either extracted from an attached document (docx/pdf/xlsx) or pasted by the user. Pass file + image (1-based index from the image manifest): use the attachment file name exactly as shown (e.g. 报告.docx), or file="chat-images" for pictures the user pasted straight into the conversation (their manifest line starts with [Chat images a-b / chat-images] or [对话图片 a-b / chat-images], and N is within that a-b range). Pasted images are sent only once and stripped from later turns, so re-read them here whenever you need the picture again. (2) An image FILE saved on the connected AGENT (e.g. a screenshot you produced via agent_exec). Pass path ONLY — a file inside the agent working directory; relative paths resolve against it. IMPORTANT: do NOT invent or guess a path. If you are not certain the file exists at that exact path, list the directory first (agent_file, or agent_exec ls/dir) and pass the real name. Use this tool when you need specific details from an image.',
      parameters: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'Document source: attachment file name exactly as shown in the manifest, e.g. 报告.docx. Pair with image.' },
          image: { type: 'integer', description: 'Document source: image index from the manifest, starting at 1. Pair with file.' },
          path: { type: 'string', description: 'Agent source ONLY: path to an image file already saved on the connected agent. Relative paths resolve against the agent working directory; absolute paths and ~ are also accepted. Do NOT guess this — verify the real file name with a directory listing first; a wrong path returns a "file not found" error. For images that came from the chat (document attachments or pasted pictures) use file + image instead, not path.' },
          question: { type: 'string', description: 'Optional: what specific detail to focus on; omit for a full re-description' }
        },
        required: []
      }
    }
  },
];
