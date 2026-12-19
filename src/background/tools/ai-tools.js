// ai-tools - ai collaboration tool definitions

export const AI_TOOLS = [
  {
    id: 'clarify_question',
    category: 'ai_collaboration',
    execution: 'background',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'clarify_question',
      description: 'Ask the user a clarifying question with options when the task is ambiguous. Pauses execution until user responds',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          recommendedOption: { type: 'integer', description: '0-based index of the recommended option in options' },
          allowCustomInput: { type: 'boolean' },
          allowAdditionalInfo: { type: 'boolean' }
        },
        required: ['question', 'options', 'recommendedOption']
      }
    }
  },
  {
    id: 'plan_task',
    category: 'ai_collaboration',
    execution: 'background',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'plan_task',
      description: 'Plan and decompose a complex task into subtasks for structured execution. Call this tool alone: do not combine it with other tool calls in the same turn; put other intended actions into the subtask descriptions',
      parameters: {
        type: 'object',
        properties: {
          taskDescription: { type: 'string' },
          subtasks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
                description: { type: 'string' },
                dependencies: { type: 'array', items: { type: 'string' } },
                estimatedSteps: { type: 'integer' }
              },
              required: ['id', 'name', 'description']
            }
          },
          isComplex: { type: 'boolean' },
          strategy: { type: 'string', enum: ['sequential', 'parallel', 'dependency'], description: 'Execution strategy: sequential = run subtasks in listed order; parallel = run independent subtasks concurrently; dependency = run subtasks in topological order derived from their dependencies' },
          failureStrategy: { type: 'string', enum: ['stop', 'continue', 'skip'], description: 'What to do when a subtask fails after retries: stop = halt remaining subtasks and roll back; continue/skip = keep executing the rest (default continue)' },
          maxRetries: { type: 'integer', description: 'Max retries per failed subtask (default 1, clamped to 0-3)' },
          maxParallel: { type: 'integer', description: 'Max concurrent subtasks when strategy is parallel (default 3, clamped to 1-8)' }
        },
        required: ['taskDescription', 'subtasks']
      }
    }
  },
  {
    id: 'search_chats',
    category: 'ai_collaboration',
    execution: 'background',
    parallelizable: true,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'search_chats',
      description: 'Search past conversation history for context or previous answers',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search keyword; empty returns all' },
          maxResults: { type: 'integer' },
          searchScope: { type: 'string', enum: ['current_session', 'all_sessions'] }
        }
      }
    }
  },
  {
    id: 'preview_ui',
    category: 'ai_collaboration',
    execution: 'background',
    parallelizable: false,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'preview_ui',
      description: 'Preview or retrieve a UI prototype. preview: render HTML in side panel (requires html+title); get: load a previously saved prototype (requires prototypeId)',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['preview', 'get'], description: 'preview: render HTML (requires html+title); get: load saved prototype (requires prototypeId)' },
          html: { type: 'string', description: 'Required for preview: HTML content to render' },
          title: { type: 'string', description: 'Required for preview: title of the prototype' },
          description: { type: 'string' },
          prototypeId: { type: 'string', description: 'Required for get: ID of saved prototype' }
        },
        required: ['action']
      }
    }
  },
  {
    id: 'dispatch_task',
    category: 'ai_collaboration',
    execution: 'background',
    parallelizable: true,
    requiresConfirmation: false,
    type: 'function',
    function: {
      name: 'dispatch_task',
      description: 'Dispatch a task to a sub-agent for parallel or specialized execution',
      parameters: {
        type: 'object',
        properties: {
          subAgentId: { type: 'string' },
          task: { type: 'string' }
        },
        required: ['subAgentId', 'task']
      }
    }
  },
  {
    id: 'manage_todo',
    category: 'ai_collaboration',
    execution: 'background',
    parallelizable: false,
    parallelizableActions: ['list'],
    requiresConfirmation: false,
    confirmationActions: ['delete'],
    type: 'function',
    function: {
      name: 'manage_todo',
      description: 'Create, list, update or delete items in the user\'s To-do panel. Call it whenever the user asks to add, check, complete, reprioritize, reschedule or remove a personal todo. For update/delete you must first obtain the id via action=list. This tool does NOT remind the user; if a reminder/timed run is needed, also create a scheduled task with manage_schedule.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['create', 'list', 'update', 'delete'], description: 'create: add one todo; list: query todos; update: change fields or status; delete: remove one todo' },
          id: { type: 'string', description: 'Required for update/delete: todo id returned by action=list' },
          title: { type: 'string', description: 'Required for create: todo title' },
          note: { type: 'string', description: 'Optional note/description' },
          priority: { type: 'string', enum: ['high', 'medium', 'low'], description: 'Priority; omit to leave unset' },
          dueAt: { type: 'string', description: 'Deadline as absolute local time like "2026-11-12 18:00" (or ISO string / epoch ms). Never pass relative wording; compute the absolute date yourself from the current time' },
          link: { type: 'string', description: 'Related URL (http/https)' },
          status: { type: 'string', enum: ['pending', 'doing', 'done'], description: 'For update: new status (done = mark completed)' },
          scope: { type: 'string', enum: ['active', 'done', 'all'], description: 'For list: which group to return, default active' },
          limit: { type: 'integer', description: 'For list: max items to return, default 50' }
        },
        required: ['action']
      }
    }
  },
  {
    id: 'manage_schedule',
    category: 'ai_collaboration',
    execution: 'background',
    parallelizable: false,
    parallelizableActions: ['list'],
    requiresConfirmation: false,
    confirmationActions: ['delete'],
    type: 'function',
    function: {
      name: 'manage_schedule',
      description: 'Create, list, update, enable/disable, delete or run-now the user\'s scheduled tasks. A scheduled task automatically runs the given prompt in the background and writes the question + result into a chat session. Choose where results go with sessionTarget: "current" (default, same conversation as this chat) or "dedicated" (a separate session created on first run). For update/toggle/delete/run you must first obtain the id via action=list.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['create', 'list', 'update', 'toggle', 'delete', 'run'], description: 'create: add a task; list: query tasks; update: change fields; toggle: enable/disable; delete: remove; run: execute immediately' },
          id: { type: 'string', description: 'Required for update/toggle/delete/run: task id returned by action=list' },
          name: { type: 'string', description: 'Required for create: short task name' },
          prompt: { type: 'string', description: 'Required for create: instruction executed on every run' },
          description: { type: 'string', description: 'Optional task description' },
          sessionTarget: { type: 'string', enum: ['current', 'dedicated'], description: 'Where run results are written. current (default): this same conversation, so each run appends a new Q&A here; dedicated: a separate session created and bound on the first run, keeping this conversation clean. Ask the user which they prefer if unclear.' },
          sessionId: { type: 'string', description: 'Optional: bind the task to an explicit existing session id (overrides sessionTarget).' },
          schedule: {
            type: 'object',
            description: 'Required for create: when to run',
            properties: {
              type: { type: 'string', enum: ['once', 'interval', 'cron'], description: 'once: single run; interval: repeat every N; cron: 5-field cron expression' },
              value: { type: 'string', description: 'once+absolute: "2026-11-12 09:00" (local time); once+relative: interval like "30m"; interval: "30m"/"2h"/"1d"; cron: e.g. "0 9 * * *"' },
              onceMode: { type: 'string', enum: ['absolute', 'relative'], description: 'Only for type=once, default absolute' }
            },
            required: ['type', 'value']
          },
          contextUrl: { type: 'string', description: 'Optional page URL whose content is attached to each run' },
          contextMode: { type: 'string', enum: ['fetch', 'url_only'], description: 'fetch: read page text; url_only: pass URL only' },
          maxRuns: { type: 'integer', description: 'For interval tasks: stop after this many runs' },
          endAt: { type: 'string', description: 'For interval tasks: stop after this absolute local time, e.g. "2026-12-31 23:59"' },
          enabled: { type: 'boolean', description: 'Default true; false creates/disables a paused task' }
        },
        required: ['action']
      }
    }
  },
];

// M-new-1：doneCriteria 子任务达标断言的 schema。默认**不**随 AI_TOOLS 静态下发
//（关闭完成度校验时下发给模型的工具定义逐字节=基线）；由 getTools 在
// completionVerification.enabled 为真时动态注入到 plan_task 的 subtask items。
export const PLAN_TASK_DONE_CRITERIA_ITEM = {
  type: 'array',
  description: 'Optional objective done-criteria to verify this subtask truly achieved its goal. Only verified when the "completion verification" setting is enabled. Unknown check types are ignored (fail-closed). Leave empty for open-ended subtasks. For a criterion to be EVALUABLE: element_exists/element_absent/attribute_equals need a VALID CSS selector in target; text_contains MUST set expected to the exact substring to find; url_matches set target to a URL substring. A malformed selector or text_contains without expected cannot be evaluated (reported as evidence-unavailable, neither pass nor fail). NON-BROWSER checks (require the local Agent to be connected): command_exit_zero / command_output_matches put a shell command in target (output_matches also needs expected substring); file_exists / file_absent / file_contains put a file path in target (file_contains also needs expected). Command evidence has two modes: by default (rerun/verification loop OFF) only READ-ONLY commands and file checks are auto-verified, and a test/build command (pytest, npm test, make ...) is NOT read-only and is reported as evidence-unavailable, not run. When completion RE-VERIFICATION (rerun) is additionally enabled, allow-tier commands (test/build such as pytest/npm test/make, per the local agent command policy) MAY be auto-run and their exit code taken as evidence, while confirmation-tier and denied-tier commands are NEVER force-run (reported as needing manual confirmation or refused, i.e. evidence-unavailable, never a false pass). In rerun mode, if independent evidence finds a criterion unmet the subtask may automatically be given one more attempt with a targeted directive listing exactly what is still missing, until criteria are met or safety limits (progress must strictly shrink, retry cap, budget) stop it.',
  items: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      check: { type: 'string', enum: ['element_exists', 'element_absent', 'text_contains', 'url_matches', 'attribute_equals', 'command_exit_zero', 'command_output_matches', 'file_exists', 'file_absent', 'file_contains'] },
      target: { type: 'string', description: 'Meaning depends on check: element_exists/element_absent/attribute_equals -> CSS selector (verification pierces shadow DOM/iframe); url_matches -> a URL substring; text_contains -> optional fallback text (prefer expected); command_exit_zero/command_output_matches -> a shell command; file_exists/file_absent/file_contains -> a file path. ' },
      expected: { type: 'string', description: 'text_contains -> substring to find in page text. attribute_equals -> MUST be the form "attr=value" (one = separated pair). url_matches -> fallback substring when target absent. command_output_matches / file_contains -> substring that the command output / file content must contain. ' }
    },
    required: ['check']
  }
};
