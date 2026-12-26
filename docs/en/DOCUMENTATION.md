> ← Back to [README](../../README.md) · [中文文档](../zh/DOCUMENTATION.md)

# AI Helper — Full Documentation

Complete technical reference for AI Helper: architecture, all 49 feature areas, the 48 built-in tools, the optional Agent service, configuration options, state management design, and the FAQ.

For a quick overview of what AI Helper can do and how to install it, head back to the [README](../../README.md).

## Table of Contents

- [Architecture Overview](#architecture-overview)
- [Core Data Flow](#core-data-flow)
- [Project Structure](#project-structure)
- [Core Features](#core-features)
- [Built-in Tools](#built-in-tools-48-configurable--mcp-dynamic-extensions)
- [Tech Stack](#tech-stack)
- [Agent Service](#agent-service)
- [Getting Started](#getting-started)
- [Configuration Reference](#configuration-reference)
- [State Management Design](#state-management-design)
- [FAQ](#faq)

---

## Architecture Overview

The project uses a **five-layer architecture**, communicating via Chrome Extension API messaging channels:

```
┌──────────────────────────────────────────────────────────────┐
│                   Side Panel (UI Layer)                       │
│  side_panel.html + src/side_panel/*.js                        │
│  Chat Management | Multi-session Tabs | Markdown/Mermaid      │
│  Prompt Management | Selection Query | Input History          │
│  Execution Logs | Clarification/Confirmation Dialogs          │
│  UI Prototype Preview | Quality Assessment | Message TOC      │
│  Multi-Agent Manager | Token Stats | Agent Selector           │
│  Image Recognition Input | Image Annotation | File Upload     │
│  Session Export/Import | Skill Selector | MCP Service Selector│
│  Chat Export (Word/PDF) | Checkpoint Resume | Message Copy    │
│  Workspace Management | File Preview | Message Search         │
│  Message Bookmarks | @ Web Page Selector | Todo List          │
│  Context Usage Indicator | Completion Feedback | Notifications│
└──────────────┬──────────────────────────────┬────────────────┘
               │  chrome.runtime.sendMessage   │
               ▼                               ▼
┌──────────────────────────┐    ┌──────────────────────────────┐
│  Background Service       │    │    Options Page (Config)      │
│  Worker (Core Logic)      │    │  options.html + src/options/  │
│                          │    │  API Key/Model/Tools/ReAct    │
│  src/background/          │    │  Reflection/Toolbar/Knowledge │
│  ├── index.js (router)    │    │  Agent Pairing Management     │
│  ├── react-loop.js (ReAct)│    │  Toolbox (MCP + Skill Mgmt)  │
│  ├── react-reflection.js  │    └──────────────────────────────┘
│  ├── context-summarizer.js│
│  ├── context-compactor.js │    ┌──────────────────────────────┐
│  ├── tool-executor.js     │    │    Agent Service (Optional)    │
│  ├── tool-preselector.js  │    │  agent/ (Node.js Process)     │
│  ├── notifier.js          │    │  HTTP REST + WebSocket        │
│  ├── scheduler.js         │    │  File R/W | Cmd Exec | Search │
│  ├── local-agent-client.js│    │  Skill System                 │
│  ├── config.js            │    │  MCP Protocol Extensions      │
│  ├── state.js             │    │  Local RAG Knowledge Base     │
│  ├── agent-dispatcher.js  │    │  Path Sandbox | Security      │
│  ├── stream-controller.js │    │  File Upload API              │
│  ├── token-recorder.js    │    └──────────────────────────────┘
│  └── constants.js         │
└──────────────┬─────────────┘
               │
               │  chrome.tabs.sendMessage
               ▼
┌──────────────────────────────────────────────────────────────┐
│           Content Script (Page Tool Execution)                │
│  src/content/*.js (injected into web pages)                   │
│  ├── index.js (message routing, page tools)                   │
│  ├── page-tools.js (content extraction, a11y tree, Markdown)  │
│  ├── page-interaction.js (interactive element query)          │
│  ├── interaction-tools.js (interaction, TTS, eyedropper)      │
│  ├── advanced-tools.js (video, perf audit, Shadow DOM, screenshot)│
│  ├── shadow-dom-utils.js (Shadow DOM + iframe penetration)    │
│  └── selection-toolbar.js (selection floating toolbar)        │
└──────────────────────────────────────────────────────────────┘
               │
               ▼
┌──────────────────────────────────────────────────────────────┐
│           Offscreen Document (Auxiliary Layer)                 │
│  src/offscreen/ (Clipboard Operations)                        │
│  │   ├── offscreen.html + offscreen.js (clipboard MV3-compatible implementation)      │
└──────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│                   Storage (Persistence)                       │
│  src/storage/                                                 │
│  ├── db.js (IndexedDB wrapper, transaction retry, auto-migration)│
│  ├── session-store.js (Session Storage Adapter)               │
│  └── token-store.js (Token Stats Storage)                     │
└──────────────────────────────────────────────────────────────┘
```

### Core Data Flow

```
User Input → Side Panel (Agent Selection, optional image/file, optional Skill/MCP)
  → chrome.runtime.sendMessage('CALL_API')
    → Background: MCP Tool Injection → Tool Preselection → ReAct Loop
      → Token Budget Management → Context Pressure Monitoring → Token Stats
      → LLM API Call (OpenAI Compatible, retry & exponential backoff, streaming + DeepSeek thinking)
        → If tool needed: Confirmation Check (sensitive ops) → Execute Tool
          ├── Background (Tab management, bookmarks, etc.)
          ├── Content Script (Page interaction, content extraction, etc.)
          ├── Local Agent (File R/W, command exec, MCP tools, etc.)
          └── Offscreen Document (Clipboard R/W)
        → Tool Observation Hint (zero-cost inline rule) → Result Cache → Feed back to LLM
      → Task Decomposition & Parallel Execution (plan_task, sub-agent dispatch)
      → Post Reflection: Multi-dimensional Quality Assessment → Pass/Revise/Retry
    → chrome.runtime.sendMessage('API_COMPLETE')
  → Side Panel: Markdown, Mermaid, Quality Display, Token Stats Update
  → Desktop Notification (when the side panel is not visible) + completion sound/confetti
```

---

## Project Structure

```
ai-helper/
├── agent/                               # Agent Service (Node.js Standalone)
│   ├── bin/agent.js                     # CLI startup script
│   ├── publish.sh                        # NPM publish script
│   ├── PUBLISH.md                        # Publishing docs
│   ├── src/
│   │   ├── server.js                    # HTTP + WebSocket server
│   │   ├── executor.js                  # Command execution engine (stream/block)
│   │   ├── process-tree.js              # Process tree management (full-chain cleanup)
│   │   ├── security.js                  # Path sandbox + command security tiers
│   │   ├── config.js                    # Agent config (disk persistence)
│   │   ├── auth.js                      # Pairing auth (6-digit dynamic code)
│   │   ├── search.js                    # File/content search (fd/rg acceleration)
│   │   ├── logger.js                    # Structured logging
│   │   ├── trash.js                     # File trash bin (soft delete + 7-day cleanup)
│   │   ├── i18n.js / sys-lang.js        # Agent i18n & system language detection
│   │   ├── locales/                     # Agent-localized messages
│   │   ├── rag/                         # Local knowledge base (RAG)
│   │   │   ├── routes.js               # RAG API routes
│   │   │   ├── manager.js              # Collection CRUD & enable/disable
│   │   │   ├── install.js              # Dependency check/install/auto-recovery
│   │   │   ├── searcher.js             # Vector + keyword hybrid search
│   │   │   ├── document/ / embedding/ / store/  # Parsing / Embedding / Storage
│   │   │   └── url-guard.js / errors.js / probe-child.mjs
│   │   ├── skill/                       # Skill System
│   │   │   ├── loader.js               # Skill loader (JSON/YAML/SKILL.md)
│   │   │   ├── registry.js             # Skill registry
│   │   │   ├── executor.js             # Workflow Skill executor
│   │   │   ├── markdown-loader.js      # Agent Skill loader (SKILL.md)
│   │   │   └── template.js             # Skill templates
│   │   └── mcp/                         # MCP Protocol Support
│   │       ├── client.js               # MCP Client (JSON-RPC 2.0)
│   │       ├── registry.js             # MCP Server registry
│   │       ├── transport.js            # Stdio transport
│   │       └── mcp-config.js           # MCP configuration
│   └── package.json
├── icons/                               # Extension icons
│   ├── icon16.png / icon48.png / icon128.png
│   └── README.md
├── libs/                                # Third-party deps (CDN/local)
│   ├── marked.min.js                    # Markdown rendering engine
│   ├── mermaid.min.js                   # Mermaid diagram engine
│   ├── qrcode.min.js                    # QR code generation
│   ├── pdf.worker.min.js               # PDF.js Worker (PDF extraction)
│   ├── html2canvas.min.js              # HTML canvas capture (PDF export)
│   ├── jspdf.min.js                     # jsPDF generation
│   └── github-markdown-light.min.css    # GitHub-style Markdown CSS
├── scripts/                             # Build & tooling scripts
│   ├── fix-build.js                     # Fix @crxjs/vite-plugin build artifacts
│   ├── silent-build.js                  # Silent build (CI-friendly, only outputs on failure)
│   ├── generate-icons.js                # Icon generation script
│   ├── deploy-pages.sh                  # Pages deployment script
│   ├── push-all.sh                      # One-click push to all remotes
│   ├── sync-wiki-to-gitee.sh            # Sync GitHub Wiki to Gitee
│   ├── auto-record.py                   # Demo video auto-recording
│   ├── gen-competition-pdf.py           # Competition doc PDF generation
│   └── gen-portfolio-pdf.py             # Portfolio PDF generation
├── styles/
│   └── styles.css                       # Content Script floating box styles
├── src/                                 # Extension source code
│   ├── background/                      # Background Service Worker
│   │   ├── index.js                     # Entry: message routing, session mgmt, agent health
│   │   ├── react-loop.js               # ReAct inference loop (core, with 2-tier reflection + tool observation hint)
│   │   ├── react-reflection.js         # Reflection system (post / sub-task) + tool observation hint rules
│   │   ├── goal-evaluator.js           # Goal-mode evaluator (temperature-0 short call, JSON verdict only)
│   │   ├── goal-store.js               # Goal registry (in-memory authority + sessionGoals mirror)
│   │   ├── checkpoint-state.js         # Shared read/write of the resume scene (RESUME_STATE_KEYS / buildResumeState)
│   │   ├── context-summarizer.js       # Incremental context summarization (long chats)
│   │   ├── context-compactor.js        # Manual context compaction (history digest)
│   │   ├── tool-executor.js            # Tool registration, execution dispatch, MCP injection
│   │   ├── tool-preselector.js         # Tool preselection (lightweight API pre-filter)
│   │   ├── tool-helpers.js             # Shared tool helpers (download, screenshot, etc.)
│   │   ├── tool-debugger.js            # CDP debug bridge (debug_page executor)
│   │   ├── tool-memory.js              # Long-term memory tool handler
│   │   ├── tool-screenshot.js          # Screenshot tool handler
│   │   ├── notifier.js                 # Desktop notification center (multi-instance dedup)
│   │   ├── panel-visibility.js         # Panel visibility decision for notifications
│   │   ├── scheduler.js                # Scheduled task engine (Cron / interval / one-time)
│   │   ├── scheduler-rules.js          # Schedule rule parsing & next-run calculation
│   │   ├── detach-window.js            # Detached window (popup) state restore
│   │   ├── local-agent-client.js       # Agent HTTP/WebSocket communication
│   │   ├── agent-dispatcher.js         # Sub-task dispatch for agents
│   │   ├── stream-controller.js        # Stream response controller
│   │   ├── token-recorder.js           # Token usage stats recorder
│   │   ├── config.js                    # Config R/W
│   │   ├── constants.js                # Defaults, 48 built-in tools, category mapping
│   │   ├── state.js                    # Multi-session cancel control, API counter
│   │   └── tools/                       # Tool definitions by category
│   │       ├── browser-tools.js        │ Page interaction + Form + Content (15)
│   │       ├── tab-tools.js            │ Tab mgmt + Bookmarks/History (3)
│   │       ├── storage-tools.js        │ Storage mgmt + Network (4)
│   │       ├── media-tools.js          │ Media output + Debug/Dev (7)
│   │       ├── ai-tools.js             │ AI Collaboration + Debug/Dev (6)
│   │       ├── agent-tools.js          │ Local Agent + AI Collaboration (7)
│   │       ├── debugger-tools.js       │ CDP debug tool definitions (debug_page)
│   │       ├── rag-tools.js            │ Knowledge base tools (knowledge_*)
│   │       └── memory-tools.js         │ Long-term Memory (1)
│   ├── content/                         │ Page-injected scripts
│   │   ├── index.js                     # Entry: message routing dispatch
│   │   ├── page-tools.js               # Page content tools (extraction, search, a11y tree)
│   │   ├── page-extract.js             # Page extraction toolkit (8 exported functions)
│   │   ├── page-interaction.js         # Interactive element query (query_interactive_elements)
│   │   ├── page-utils.js               # Page utility functions
│   │   ├── interaction-tools.js        # Interaction tools (click, fill, TTS, etc.)
│   │   ├── advanced-tools.js           # Advanced tools (video, perf, Shadow DOM, etc.)
│   │   ├── shadow-dom-utils.js         # Shadow DOM recursive penetration + same-origin iframe
│   │   ├── selection-toolbar.js        # Selection floating toolbar
│   │   └── selection-toolbar-styles.js # Selection floating toolbar styles
│   ├── offscreen/                       # Offscreen Document (clipboard ops)
│   │   ├── offscreen.html              # Offscreen page
│   │   └── offscreen.js                # Clipboard API bridge
│   ├── side_panel/                      # Side Panel UI
│   │   ├── index.js                     # Entry: event binding, config, keyboard shortcuts
│   │   ├── chat-manager.js             # Chat management (send/receive, logs, export/import)
│   │   ├── chat-streaming.js           # Streaming output (STREAM_START/CHUNK/DONE)
│   │   ├── chat-panels.js              # Execution log panel + reflection display
│   │   ├── chat-resume.js              # Checkpoint resume
│   │   ├── chat-export.js              # Chat export (Word/PDF/image)
│   │   ├── chat-copy.js                # Message copy
│   │   ├── markdown-render.js          # Markdown/Mermaid rendering & interaction
│   │   ├── tool-panel.js               # Tool selection popup (category filter, search)
│   │   ├── prompt-manager.js           # Prompt management (CRUD, quick select, drag sort)
│   │   ├── agent-manager.js            # Multi-agent management UI
│   │   ├── agent-store.js              # Agent data persistence
│   │   ├── agent-at-selector.js        # Agent @ selector (agent tab + page tab)
│   │   ├── page-selector.js            # @ page selector (inject current tab context)
│   │   ├── token-stats-panel.js        # Token statistics panel
│   │   ├── session-manager.js          # Multi-session storage API
│   │   ├── session-manager-ui.js       # Session tabs UI (switch, rename, archive)
│   │   ├── clarify-dialog.js           # Clarification dialog (concurrent queue, countdown, audio alert)
│   │   ├── confirm-dialog.js           # Sensitive operation confirmation dialog (concurrent queue)
│   │   ├── interaction-gate.js         # Single-modal gate for confirm/clarify (FIFO display arbitration + displayed receipt upstream)
│   │   ├── ui-prototype.js             # UI prototype preview & management
│   │   ├── message-toc.js              # Message table of contents (auto-nav)
│   │   ├── input-history.js            # Input history (arrow key recall)
│   │   ├── image-preview.js            # Image preview, compression, multi-switch, annotation
│   │   ├── image-helpers.js            # Image visibility detection, thumbnails, screenshot btn
│   │   ├── file-extract.js             # File extraction (PDF/Word/Excel/Text), Agent upload
│   │   ├── skill-selector.js           # Skill/MCP service quick selector
│   │   ├── export-import.js            # Session export/import (batch select, format validate)
│   │   ├── execution-log-render.js     # Execution log rendering (task groups, real-time)
│   │   ├── log-summary-adaptive.js     # Log summary area adaptive degradation
│   │   ├── workspace-manager.js        # Workspace data mgmt (cache, icons, formatting)
│   │   ├── workspace-panel.js          # Workspace UI panel (tree, preview, upload)
│   │   ├── bookmark-manager.js         # Bookmark data mgmt (IndexedDB)
│   │   ├── bookmark-panel.js           # Bookmark UI panel (search, grouped view)
│   │   ├── search-panel.js             # Message search UI (full-text, dual-mode)
│   │   ├── schedule-panel.js           # Scheduled task panel (create/edit/history)
│   │   ├── side-rail.js                # Right entry rail (6 slots, viewport clamp, pointer whitelist)
│   │   ├── todo-model.js               # Todo pure logic (grouping, date math, priority/link normalization, Markdown digest)
│   │   ├── todo-manager.js             # Todo orchestration (optimistic update, serialized writes, rollback)
│   │   ├── todo-panel.js               # Todo floating panel UI (two tabs, status menu, priority, links, drag sort)
│   │   ├── goal-panel.js               # Goal panel (🎯 chip, goal bar, intent hint, GOAL_UPDATE listener)
│   │   ├── session-dock.js             # Running-session dock (three-state chips, +N rollup, stale downgrade)
│   │   ├── version-info.js             # Version info dialog (version/tag/commit)
│   │   ├── context-indicator.js        # Context usage indicator + manual compaction entry
│   │   ├── completion-feedback.js      # Completion feedback (sound/confetti/notification)
│   │   ├── provider-selector.js        # Provider/model selector (search filter + sort)
│   │   ├── toolbar-adapt.js            # Input toolbar adaptive degradation
│   │   ├── icons.js                     # Shared SVG icon constants
│   │   ├── state.js                     # Global state management (Proxy dual-export)
│   │   ├── utils.js                     # Utilities (Toast, system prompt builder, etc.)
│   │   └── constants.js                # Temperature presets, tool category names
│   ├── options/                         # Extension options page
│   │   ├── index.js                     # Entry: tab switching, form events, agent pairing
│   │   ├── config-manager.js           # Config R/W management
│   │   ├── config-io.js                # Config import/export
│   │   ├── save-bar.js                 # Save bar (sticky at bottom on overflow)
│   │   ├── profile-manager.js          # Provider profiles (new/copy/rename/switch)
│   │   ├── model-fetcher.js            # Model list auto-fetch
│   │   ├── knowledge-panel.js          # Knowledge base panel (create/import/disable)
│   │   ├── memory-panel.js             # Memory vector config panel (probe/save/reindex/status)
│   │   ├── toolbar-config.js           # Toolbar config (drag sort, domain blocklist)
│   │   ├── toolbox-config.js           # Toolbox config entry
│   │   ├── toolbox-shared.js           # Toolbox shared state & helpers
│   │   ├── toolbox-mcp.js              # MCP server management (CRUD, connect, env vars)
│   │   ├── toolbox-skills.js           # Skill management (categories, import, editor)
│   │   ├── toolbox-rag.js              # Knowledge base dependency install & status
│   │   └── constants.js                # Default system prompts and config constants
│   ├── storage/                         # IndexedDB persistence layer
│   │   ├── db.js                        # IndexedDB wrapper (transaction retry, auto-migration)
│   │   ├── session-store.js            # Session storage adapter
│   │   └── token-store.js              # Token stats storage
│   ├── config/
│   │   └── constants.js                # Storage keys, message types, etc.
│   └── shared/                          # Shared modules
│       ├── tools.js                     # Tool categories, temperature presets
│       ├── utils.js                     # Shared utility functions (makeResult, etc.)
│       ├── goal.js                      # Goal model + state machine (applyGoalVerdict as sole transition) + anchor text
│       ├── goal-intent.js               # Goal intent detection (zero-token deterministic regex)
│       ├── token-counter.js            # Token counting, budget mgmt, context compression, summaries
│       ├── context-usage.js            # Context usage calc (same source as actual sending)
│       ├── compaction-prompt.js        # Manual compaction summary prompt template
│       ├── model-profiles.js           # Provider profiles data model & migration
│       ├── i18n.js                     # Lightweight i18n (zh/en)
│       ├── logger.js                    # Unified logging module
│       └── agent-defaults.js           # Built-in agent definitions and templates
├── manifest.json                        # Chrome extension config
├── side_panel.html                      # Side panel HTML
├── options.html                         # Options page HTML
├── vite.config.js                       # Vite build config
├── package.json
└── README.md
```

---

## Core Features

### 1. Multimodal Input

#### Image Recognition Input
Attach images in conversations for multimodal understanding via Vision API (OpenAI-compatible):

- **Image Compression**: Auto-compresses large images (1024px + JPEG 65%), reducing token consumption
- **Independent API Config**: Optional separate API Base / API Key / Model for Vision
- **Global Toggle**: Enable/disable image input at any time
- **Multi-Image Upload**: Attach multiple images for comparative analysis

#### File Upload Q&A
Upload and extract file content directly in the browser — no Agent service required:

- **Supported Formats**:

| Format | Extraction Engine | Notes |
|--------|-------------------|-------|
| PDF | PDF.js (pdfjs-dist) | Full text extraction, multi-page |
| Word (.docx) | mammoth.js | Rich text → plain text |
| Excel (.xlsx/.xls) | SheetJS (xlsx) | Multi-sheet CSV export |
| Plain Text | FileReader API | 50+ extensions auto-detected |

- **Agent-Preferred Upload**: When connected to Agent, automatically uploads to working directory for direct file manipulation
- **Browser Fallback**: When Agent is unavailable, switches to browser-side extraction
- **File Preview Bar**: Shows filename, size, extraction status, supports deletion

#### Image Annotation Editor
A complete in-browser image annotation toolkit, edit images directly in preview before sending:

- **6 Annotation Tools**: Brush (B), Rectangle (R), Ellipse (E), Arrow (A), Line (L), Eraser
- **Adjustable**: Color, thickness, opacity
- **Undo Support** (up to 20 steps, Ctrl+Z)
- **Keyboard Shortcuts**: Enter to confirm, Esc to cancel
- **Auto-update**: Annotation results immediately synced to attachment list

### 2. Multi-Agent Management

Create and manage multiple custom AI agents, each with independent system prompts and tool permissions:

- **Built-in Templates**: Default Assistant, Code Review Expert, Web Automation Assistant, Data Analyst, Documentation Writer
- **Custom Agents**: Create specialized agents with custom icons, names, system prompts, models, temperatures, and tool permissions
- **Agent Selector**: Quick switching at the top of the side panel, with `@AgentName` quick-switch syntax
- **Tool Filtering**: Each agent can have its own toolset to avoid context bloat
- **Sub-task Dispatch**: `dispatch_task` supports parallel dispatch, sub-agents execute independently and return results
- **Agent Persistence**: Based on `chrome.storage.local`, persists across restarts
- **AI Create / Edit Assistant Wizard**: describe the need in natural language and let AI generate a custom assistant (system prompt / toolset, etc.); an existing assistant can also be handed to AI for rewriting / tuning

### 3. ReAct Inference Loop

The project uses the ReAct (Reasoning + Acting) pattern as its core inference engine:

1. **MCP Tool Dynamic Injection**: Before each inference cycle, automatically pulls the latest MCP tool list from Agent and injects it into RAW_TOOLS
2. **Tool Preselection** (off by default): before the main model call, a lightweight API pre-check determines which tools are needed, narrowing 48 built-in tools down to 5-10 relevant ones to cut token usage. Simple questions can be answered directly, skipping the inference loop. The switch has been removed from the options page and ships disabled; enable it by importing a config with `enableToolPreselect: true`, and it only kicks in once more than 10 tools are in play (fixed threshold constant)
3. **Inference Loop**: LLM thinks → decides to call tools → executes tools → results fed back → continues reasoning
4. **Token Budget Management**: Dynamically calculates available token budget per model context window (80%), truncates by token count, retains tool_calls/tool message pairing integrity
5. **Context Pressure Monitoring**: Three-level monitoring (safe/warning/critical), auto-triggers summary compression
6. **Context Smart Compression**: Long quoted content is automatically summarized and compressed, preventing permanent context occupation
7. **Tool Result Cache**: Parallel tool results are auto-cached (30 entry limit)
8. **Parallel Tool Execution**: Tools marked as parallel in the same round are executed concurrently via `Promise.all`
9. **Task Decomposition**: `plan_task` supports sequential, parallel, and conditional execution strategies with retry/rollback/continue on failure
10. **Sub-task Dispatch**: `dispatch_task` delegates subtasks to other agents for parallel execution
11. **Streaming Response**: OpenAI streaming (SSE) with DeepSeek thinking support; replies render token-by-token in real time. Agent command output streams live as well
12. **Clarification Mechanism**: When info is incomplete, a clarification dialog pops up with auto-paused loop timer and suggested options
13. **Multi-Level Timeout Control**: API timeout 5min and tool timeout 10min are internal fixed values; overall loop timeout defaults to 4h (adjustable 10min–24h)
14. **Cancel Control**: Users can cancel the inference loop at any time, isolated per session
15. **SW Restart Recovery**: Keepalive ports monitor Service Worker silent restarts, auto-notifying Side Panel to recover. Background task state persisted to `chrome.storage.session`
16. **Checkpoint**: A checkpoint is auto-saved after each inference round, supporting resume after interruption
17. **Goal-mode continuation (optional)**: with 🎯 lit, each closing attempt first passes an independent evaluation (temperature-0 short call returning one JSON verdict); an unmet verdict appends a correction instruction and continues to the next round until met, judged impossible, or out of budget (see "38. Goal Mode")

### 4. Reflection System (Multi-Tier Quality Assurance)

| Level | Description | Trigger Condition |
|-------|-------------|-------------------|
| **Sub-task Reflection** | Evaluates sub-task result completeness and relevance | Only complex-marked sub-tasks (configurable) |
| **Post-Reflection** | Final answer 7-dimension quality scoring | Auto-executes after each inference cycle |

Post-reflection scoring dimensions: Completeness, Accuracy, Relevance, Tool Usage, Clarity, Safety, Efficiency. Based on score threshold, decides to: pass (≥7), revise (5-7), or re-execute (<5).

> Tool-result quality feedback no longer issues a separate LLM reflection call; it is handled by a zero-cost inline rule, the "Tool Observation Hint" (`[Observation Hint]`): when a tool fails / returns empty / its oversized result is condensed, a one-line rule-based hint is appended to the result to guide the model to self-adjust.

### 5. Context Compression & Token Budget Management

Smart context management strategy:

- **Context Usage Indicator**: Shows usage percentage below the input box in real time (ring progress + safe/warning/critical coloring); click for a breakdown of system prompt, tool definitions, message history, and current input
- **Manual Context Compaction**: One-click compaction of history into an AI-structured summary (session-persisted, undoable before sending; a later compaction merges the old summary with new messages)
- **Adaptive Token Estimation**: Chinese ~1.5 chars/token, English ~4 chars/token
- **Auto Context Window Detection**: Infers context window from model name (custom mappings supported, 256K by default)
- **Message Budget = Context Window - System Prompt - Tool Definitions - Output Reserve**
- **Three-Level Context Pressure**: safe / warning / critical
- **Message Summaries**: When pressure reaches critical, early messages are auto-summarized, replacing original content
- **Quote Compression**: Long quoted/selected content auto-compressed to summaries
- **Token-Level Truncation**: 70% beginning + 30% end + truncation marker

### 6. Token Statistics Panel

- **Real-time Stats**: Token consumption updated after each API call
- **Session Stats**: Current session cumulative, average per round
- **Daily Stats**: Today's cumulative, call count
- **History**: Last 7 days of token usage

### 7. Skill System

Two skill types covering deterministic automation and AI autonomous invocation:

- **Workflow Skill**: JSON/YAML-defined deterministic workflows with parameter validation and result display
- **Agent Skill**: SKILL.md-based AI capability extensions, AI autonomously invokes in conversations
- **Built-in Skill**: `skill-creator` meta-skill for creating new skills from conversations
- **Quick Selector**: "Skills" tab in the input dropdown for quick search and selection
- **Import Methods**: JSON file upload, direct Markdown writing, Zip packages (with resources), URL download
- **Skill Editor**: Visual SKILL.md editing with description, version, and resource management
- **Global Toggle**: One-click enable/disable all Skills in the options Toolbox

### 8. MCP Protocol Extension

Model Context Protocol (MCP) support for dynamically extending third-party tool capabilities:

- **MCP Tool Dynamic Injection**: Before each inference cycle, auto-pulls latest MCP tools from Agent and injects them
- **MCP Client**: JSON-RPC 2.0 communication with stdio transport
- **MCP Server Management**: Visual configuration, connection, disconnection in options "Toolbox" tab
- **Environment Variables**: Per-server independent env vars, sensitive values with password input
- **Multi-Server Support**: Connect multiple MCP Servers simultaneously, tools auto-merged and grouped by server
- **Global Toggle**: One-click enable/disable all MCP services
- **Quick Selector**: "MCP" tab in the input dropdown for quick MCP service selection

### 9. Multi-Session Management

- **Tab Switching**: Horizontal tab bar, auto-restores message history, model, tools, and temperature
- **Session Creation**: One-click creation, auto-generated title (from first user message)
- **Session Rename/Delete**: Right-click context menu
- **Session Archive/Restore (legacy snapshot channel)**: "Clear current conversation" writes to the separate `archivedSessions` store — up to 20, visible only to RAG retrieval. This is *not* the Archive Area described in section 37
- **Cross-Session Message Delivery**: Background task results auto-appended to original session
- **Persistent Storage**: Based on IndexedDB, auto-migrates from legacy `chrome.storage.local`
- **Session Export/Import**: Batch select export as `.aihelper.json`, compatible with new/legacy format import

### 10. Session Export/Import

- **Batch Export**: Dialog with multi-select, select all/deselect/current only
- **Export Format**: `.aihelper.json`, includes full message history, execution logs, reflection scores, HTML content, agent config
- **Import Compatibility**: Supports new `.aihelper.json` format and legacy message array format
- **Smart Filenames**: Single session named by session title, multi-session named by count + timestamp

### 11. Side Panel Chat

- **Natural Language Conversation**: OpenAI-compatible API, default DeepSeek V4 Pro
- **Model Switching**: Built-in DeepSeek models, custom model add/remove with context window mapping
- **Temperature Control**: 4 presets (Precision 0.2 / Daily 0.45 / Divergent 0.65 / Creative 0.9) with continuous fine-tuning
- **Memory Limit**: Configurable history message count sent to LLM
- **Isolated Chat**: Standalone Q&A mode without historical context
- **Selection Query**: Select text in side panel to show quick action menu
- **Prompt System**: Custom prompts CRUD, `/` quick select, drag-to-reorder
- **Input History**: Arrow key recall, auto-dedup management
- **System Prompt**: Auto-injects environment info (Chrome extension, OS, agent platform), enforces task planning rules
- **Question List Navigation**: Hover or `Tab`-focus the message-jump handle to expand a question list on the right; filter by question keyword, see each question's timestamp; click / `Enter` to jump to a historical question, `↑`/`↓` to move between items, and pin it (`Esc` to collapse)

### 12. Markdown & Mermaid Rendering

- Full Markdown support: code blocks (with line numbers, copy button, language tag), tables (export Excel/copy Markdown), quotes, lists
- **Three-Phase Placeholder Strategy**: Mermaid → Code blocks → Tables extracted as placeholders sequentially, restored after rendering
- Mermaid diagrams: flowcharts, sequence diagrams, Gantt charts, etc. Zoom (Ctrl+scroll), drag-pan, download PNG, copy to clipboard, view source
- **Rendering stability**: on failure the source is auto-repaired and retried; `.mermaid` elements are rendered one by one (not in a batch) to avoid a batch DOM-reference invalidation after session switches taking down the whole render; failures only log a debug line and never inject an error block
- **Table Cell Inline Markdown**: Supports bold, italic, code, strikethrough

### 13. UI Prototype Preview System

- **Inline Preview**: iframe `srcdoc` rendering, auto-detects complete docs vs fragments
- **Zoom Control**: 0.25x-2.0x, Ctrl+scroll / Ctrl+0 to reset
- **Prototype Library**: Save to IndexedDB, supports open/edit/delete
- **Export**: Download as .html or open in new tab
- **Continue Optimization**: One-click fills optimization instructions into input

### 14. Message Operations

| Operation | Description |
|-----------|-------------|
| Copy Message | Copy raw Markdown content |
| Edit & Resend | Refill message into input box |
| Quote Follow-up | Set assistant message as quoted context (auto-compressed) |
| Export Word | Markdown → styled .doc download |
| Export PDF | Browser print window export |
| Export JSON | Full conversation history (with execution logs) JSON download |

### 15. Selection Floating Toolbar

Auto-appears with frosted-glass style when text is selected on any webpage:

- **AI Search**: Opens side panel and initiates search
- **Quick Actions**: Explain, Translate, Summarize
- **Include Page Context**: One-tap toggle in the menu (off by default); when on, the answer also references the surrounding paragraph and page info beyond the selected snippet, with state synced across iframes and persisted
- **Custom Tools**: Add custom prompt tools with drag-to-reorder
- **Follow-up Input**: Inline input box for direct follow-up
- **Result Panel**: Draggable, resizable floating panel with Markdown rendering and lock feature
- **Suggested Follow-ups**: Auto-generated follow-up buttons in AI responses
- **Custom Q&A & tool calls**: a "manage" entry in the top-right of the menu configures custom prompts for one-tap custom Q&A after selection; the floating answer panel supports tool calls, so answers are no longer text-only
- **Configuration**: Icon-only mode, visible count, domain blocklist, temporary hide

### 16. Execution Log Panel

- **Real-time Mode**: Live updates during inference with pulse animation
- **Static Mode**: Complete execution timeline displayed on completion
- **Task Group Visualization**: Complex tasks grouped by task groups, with collapse/expand
- **Node Details**: Tool name, status, duration, input params, output content, API request details
- **Summary Stats**: Total nodes, success/failure count, sub-task progress
- **Status Filtering**: Filter by success/failure/sub-task
- **Single Expand**: Click title to expand/collapse individual details

### 17. Quality Assessment Display

Post-reflection result visualization:

- **Overall Score**: 0-10, color-coded (green/yellow/red) + emoji
- **7-Dimension Radar**: Per-dimension progress bar
- **Issue Discovery**: Specific issues and improvement suggestions
- **Evaluation Process**: Round count, decision, reasoning details

### 18. Message Table of Contents (TOC)

Hover over assistant messages to auto-generate floating navigation:

- Auto-extracts H1-H6 headings
- Floating panel, smooth scroll to target
- 1.5s highlight flash effect
- **Question-density dots**: the message-jump navigator renders density markers along the rail by question count, merging dense clusters and highlighting the current item, so the distribution of questions is obvious at a glance in long sessions; message locating and scroll restoration are adapted to `content-visibility` layouts

### 19. Long-term Memory System

AI Helper has long-term memory capabilities, storing and retrieving user information across sessions. Extraction, storage and recall run inside the **Agent service** (entries live in `~/.ai-helper-agent/memory/global-memory.json`, derived vectors in `memory-vectors.json`); the extension only forwards requests and assembles the injection for the current turn:

- **Memory Storage**: AI automatically identifies important information (preferences, knowledge, decisions) and calls `agent_memory` to store it
- **Memory Types**: Supports fact memory and conversation summary memory
- **Two-Channel Recall**: keywords by default; once an embedding is configured in the options page **Memory** tab, a semantic vector channel joins and the two channels fuse by rank (the semantic tier takes pure top-K by similarity, with no absolute score floor)
- **Three Tiers**: `none` (vectors disabled, keywords only) / `remote` (OpenAI-compatible endpoint) / `local` (local model, requires the RAG dependency); when vectors are unavailable it silently falls back to keywords without affecting the conversation
- **Fingerprint & Rebuild**: vectors are filed under a fingerprint of source + model + dimensions + prefix; after a config change old vectors become incomparable — use **Rebuild vector index** in the Memory tab (the status card shows a "stale" badge)
- **Memory Management**: Auto-review memory quality, merge duplicates, evict low-value memories
- **Tag Classification**: Preference, knowledge, decision, and custom tag categories
- **Importance Scoring**: 1-10 scale for priority sorting
- **Auto-Archival**: Facts capped at 50, summaries at 20, exceeding triggers auto-compaction
- **Context Budget**: the side panel memory toggle and history limit (unlimited / recent 2–200 entries) are global settings controlling how much memory context each turn carries

### 20. ReAct Checkpoint Resume

Automatically saves checkpoints during task execution, supporting one-click recovery after interruption:

- **Auto-save**: Checkpoint automatically saved to IndexedDB after each ReAct inference cycle
- **SW Restart Recovery**: Service Worker silent restart recovery via `chrome.storage.session`
- **Manual Resume**: Interrupted task message cards show a "Continue" button, with optional description to resume
- **Streaming Output Preservation**: Streaming output after recovery is fully saved to message history, persists across page refreshes
- **TTL Auto-expiry**: Checkpoints auto-clean after 7 days to prevent data accumulation
- **Multi-connection Management**: IndexedDB supports safe close & rebuild for SW + Side Panel dual connections

### 21. @ Web Page Tab Selector

Input `@` to open a selector with a "Web Pages" tab for quickly selecting current browser tabs as conversation context:

- **Tab List**: Lists all open tabs in the current window, showing favicon, title, and URL
- **Current Page Marker**: Highlights the currently active tab
- **Keyword Filter**: Quick filter by title/URL
- **Context Injection**: Automatically injects page content as conversation context after selection
- **Dynamic Count Display**: Tab titles show option count in real-time (e.g., "Assistants (5)" "Pages (12)")

### 22. Shadow DOM Deep Penetration

Supports recursive penetration of Shadow DOM and same-origin iframes for element lookup and manipulation:

- **Recursive Penetration**: `deepQuerySelector` / `deepQuerySelectorAll` can penetrate multiple Shadow DOM layers (max depth 5)
- **iframe Support**: Automatically enters same-origin iframes for lookup
- **Visibility Detection**: Strict visibility judgment (display/visibility/opacity/dimensions)
- **React Component Support**: `keyboard_input` bypasses React synthetic event system, `fill_form` supports contenteditable/prosemirror rich text editors

### 23. Workspace Management

After connecting to the agent service, you can directly browse and manage the local file system in the sidebar:

- **Directory Tree Navigation**: Breadcrumb navigation, go up, click to expand directories, sort by name/size/modified time
- **Multi-select Operations**: Checkbox batch selection, select all/deselect all, batch download ZIP, batch delete
- **Drag & Drop Move**: Drag files/directories to target paths within the panel, drag to breadcrumb for quick move
- **Keyboard Navigation**: ↑↓ navigate, Enter open, Space select, Delete delete, F2 rename, Esc cancel
- **Directory Cache**: LRU cache for last 20 directories (30s TTL), avoids duplicate requests
- **Agent Switch Aware**: Auto-resets cache and refreshes when Agent connection state changes
- **File-based Q&A**: After selecting files, one-click to attach file paths as context to chat input
- **Upload**: Button select and drag & drop upload, streaming HTTP upload (up to 3 concurrent), with progress panel and cancel
- **Download**: Streaming download with progress bar, cancel support, directories auto-pack to ZIP
- **Virtual Scrolling**: Auto-enabled when file items exceed 200, only renders visible area, optimizes large directory performance
- **Right-click action menu**: file / directory rows expose copy path / rename / delete / move and other common actions via right-click
- **Multi-select drag**: select several files and drag the whole batch to a target directory or breadcrumb node to move them, with per-file success / failure feedback (e.g. cannot move into its own subdirectory)
- **Per-session memory**: the workspace panel remembers each session's last view (File / Git) and selected repo, restoring them when you switch back; breadcrumbs support `Ctrl` / `⌘` + click to copy that level's path

### 24. File Preview

Click files in the workspace to preview instantly without leaving the sidebar:

- **Text/Code**: Syntax-highlighted preview with line numbers (up to 1MB / 10000 lines)
- **PDF**: Built-in preview based on PDF.js, supports zoom, page flipping, fit page
- **Word (.docx)**: HTML preview based on mammoth.js conversion (up to 20MB)
- **Excel (.xlsx)**: Rendered as table via backend parsing, supports first 2000 rows
- **Images**: Built-in preview, wheel zoom + drag pan (up to 50MB)
- **File Details**: Click info button to show permissions (rwx + octal), UID/GID, MIME type, timestamps

### 25. Message Search

Built-in full-text message search in the sidebar for quickly locating historical conversations:

- **Dual-mode Search**: Global search (loads all sessions from IndexedDB) and current session search (fast query from memory)
- **Incremental Loading**: Searches current session first and displays immediately, then searches other sessions one by one, updating UI while searching
- **Advanced Syntax**: Supports `&` (AND) and `|` (OR) combination search, `&` has higher priority than `|`
- **Navigation & Positioning**: Click results to auto-switch to target session, scroll to message, 2-second highlight animation
- **Search History**: Up/down keys navigate history (up to 20 entries)
- **Search Term Highlighting**: Matching terms highlighted in preview, showing 30 characters of context before and after

### 26. Message Bookmarks

Important AI answers can be bookmarked with one click for quick review:

- **One-click Bookmark**: Click bookmark icon in message bottom action bar to bookmark/unbookmark
- **Pin Support**: Important bookmarks can be pinned to top of bookmark panel
- **Search Filter**: Supports AND/OR advanced search syntax for filtering bookmarked content
- **Grouped Display**: Grouped by current session and other sessions, matching terms highlighted
- **Quick Navigation**: Click bookmark entry to auto-jump to corresponding session message position
- **Auto-cleanup**: Orphaned bookmark records auto-removed when messages or sessions don't exist

### 27. File Trash Bin

Agent-side file deletion defaults to soft delete, moving to trash rather than physical deletion:

- **Soft Delete Protection**: Deleted files auto-moved to `~/.ai-helper-agent/.trash/` directory, original path and time recorded
- **7-day Retention**: Expired files auto-cleaned (opportunistic cleanup before each operation + periodic cleanup every 6 hours)
- **One-click Restore**: `agent_file(action=trash_restore)` can restore files to original path
- **Trash List**: View all trash entries via `agent_file(action=trash_list)`
- **API Integration**: `/api/fs/delete` defaults to trash, `/api/trash/restore` and `/api/trash/list` provide restore and list endpoints

### 28. Agent Restart & Auto-update

Agent service supports online restart and one-click update without manual terminal operation:

- **Online Restart**: `/api/agent/restart` two-phase restart (spawn helper → wait for old process exit → start new process)
- **Auto-update**: `/api/agent/update` executes `npm install -g ai-helper-agent@latest` and auto-restarts (90s timeout protection)
- **Update Cooldown**: Disallows repeated restarts/updates within 10 seconds to prevent accidental concurrency
- **Failure Fallback**: Update failures don't rollback old process, returns manual installation guide

### 29. Context Incremental Summary

When conversation context tokens exceed budget, auto-generates summaries for old tool call rounds:

- **Round Extraction**: Auto-identifies complete tool call rounds (assistant tool_calls + all tool results)
- **LLM Summary Generation**: Calls lightweight API to summarize tool calls into a one-sentence Chinese summary
- **Fallback Strategy**: Falls back to deleting old messages directly if summary request fails
- **Batch Processing**: Supports processing multiple rounds within one token excess period

### 30. Scheduled Tasks

Create scheduled tasks that automatically run preset prompts at a specified time and write results into a bound host session:

- **Three Schedule Types**: One-time (after X minutes / at a specific time), interval (e.g. `30m` / `2h` / `1d`), and 5-field Cron expressions
- **Web-page Context**: Optionally bind a page URL as context, with "fetch content" or "URL only" modes
- **Host Session**: Results land in a bound host session; if that session is deleted, a dedicated session is auto-created on execution
- **Scheduling Engine**: Built on Chrome Alarms with automatic re-hydration after Service Worker restarts
- **Management Panel**: Create / edit / delete / enable / disable / run now
- **Run History**: Records each run's status, duration, and error (up to 50 entries), expandable in the panel
- **Desktop Notifications**: Runs in the background with no sound or other alert channels; per the "Scheduled Task Notification" toggle (on by default), pops a desktop notification on completion/failure; click the notification to open the side panel
- **Termination Conditions**: Interval tasks support "max runs" and "end time"
- **Run Now**: Triggers execution and auto-navigates to the host session, scrolling to the bottom to wait for the result

### 31. Desktop Notifications & Completion Feedback

Stay informed even when tasks run in the background (managed in Options → Basic → "Completion Feedback"):

- **Three Independent Toggles**: Task completion/failure notifications, scheduled task notifications, and interaction reminders (when AI needs confirmation or clarification) — all toggleable anytime in Options with immediate effect
- **Completion/Failure Notifications**: Only pop when the side panel is not visible (no interruption when visible); success notifications auto-dismiss, failure notifications stay until manually closed; click to open the side panel at the corresponding session
- **Scheduled Task Notifications**: Scheduled tasks run in the background with no other alert channels, so they always pop when the toggle is on (default on)
- **Interaction Reminders**: Pop a desktop reminder when the inference loop waits for sensitive-operation confirmation / clarification, preventing tasks from being stuck in a dialog unnoticed; no interruption when the side panel is visible
- **Multi-instance Dedup**: Tab-specific scope allows multiple side panel instances; notification creation is centralized in the Background (globally unique) and visibility is judged per "task-originating instance", never showing duplicates
- **Completion Sound & Confetti**: Distinct success/failure sounds and a success confetti animation, each independently toggleable

### 32. Theme Switching (Light / Dark / System)

The entire UI is built on semantic color tokens and supports three theme modes (light by default); switching takes effect instantly and stays in sync across every surface (storage key `appTheme`):

- **Three modes**: System (flips live with the OS `prefers-color-scheme`) / Light / Dark
- **Two entry points**: the segmented control in Options → Basic → "Appearance" to pick directly; and the "Theme: <current>" item in the side panel's top "More" menu, which cycles Light → Dark → System
- **Cross-page sync**: switching in the side panel, options page, or selection toolbar propagates to the others instantly without a reload
- **No first-paint flash**: the resolved theme is mirrored locally and applied to the root element before scripts run, so dark-mode users never see a white flash on open
- **Fully tokenized**: body text / Markdown / tables / code blocks / blockquotes / Mermaid diagrams follow the theme (Mermaid re-renders under the new theme on switch); the selection toolbar carries its own token subset when injected into host pages and adopts the extension theme in sync
- **Exports stay light paper**: PDF / Word / HTML exports and rich-text copy are always a white-background, black-text light paper regardless of dark mode, preserving offline and print readability
- **Dark-mode quality gate**: dark mode is verified by a per-overlay contrast scan (WCAG AA) and large white-blob detection, eliminating any "mismatched" leftover colors

---

### 33. Objective Sub-task Completion Verification

Complements the "Reflection System": reflection is the model's subjective self-scoring of answer quality, whereas this feature uses real page / command evidence to **objectively** verify whether the sub-tasks decomposed by `plan_task` were actually met, instead of trusting the model's self-report (fully byte-for-byte unchanged when left off).

- **Criteria declaration**: each sub-task may carry `doneCriteria` acceptance checks supporting five check types: `element_exists` / `element_absent` / `text_contains` (must set `expected`) / `attribute_equals` / `url_matches`.
- **Objective evidence gathering**: the content side uses `deepQuerySelector` / `deepGetText` to penetrate multi-layer Shadow DOM and same-origin iframes, with `selectorQueryable` validating selector syntax; a tri-state verdict `satisfied` / `unmet` / `indeterminate` never reports an unavailable evidence channel as unmet.
- **Optional auto-rerun loop**: four gates (retryable / progress / budget / under-max) drive unmet sub-tasks back through re-execution; `isStrictSubset` strictly-checks that the missing set shrinks monotonically, halting the rerun the moment it stops to prevent oscillation. Command evidence supports two modes: a read-only hard block and the agent's three-tier gate (allow/confirm/deny).
- **Inline, non-blocking**: evidence is gathered live inside each sub-task's `onDone` (best effort) with a per-item timeout; results are surfaced as a `completionNote` without interrupting the main loop.
- **Toggles**: the "Completion Verification" switch and the "auto-rerun" sub-switch (shown only when the former is on) live in the Options → Inference tab, both persisted with config import / export.

---

### 34. Artifact Declaration & Clickable File Paths

With the Agent connected, files the AI produces via scripts are correctly surfaced in the Artifacts panel, and file paths mentioned in an answer are clickable to locate:

- **Artifact declaration**: the system prompt guides the AI to declare script-generated files with the text convention `[[artifact:path|note]]`. Static analysis (extracted from `agent_file` entries in the execution log) is the floor, declarations fill the gaps, merged by path with de-duplication; each item is tagged `source: 'static'|'declared'`.
- **stat validation against hallucination**: declared items are persisted and, when the panel opens, run through the existing `validateArtifactsAsync` `stat` check to drop hallucinated or deleted files; no new tool, no directory traversal, no Agent change.
- **Display-time marker stripping**: `[[artifact:...]]` is only for parsing and stripped before rendering so users never see the raw marker; messages without markers are preserved byte-for-byte (protecting blank lines inside code blocks).
- **Clickable paths in chat**: file paths in answer text are auto-detected and turned into clickable links. Trusted artifact paths convert directly; other candidates use fail-closed — converting only when the path resolves inside the workspace root and the file actually exists, avoiding system-path false links. Absolute paths do not split tokens across spaces.
- **Click to locate**: clicking a path link reuses the workspace panel's `locateFileInWorkspace` to locate and highlight the file in the sidebar's built-in **Workspace** panel (not the system Finder).

---

### 35. Local Voice Input (Local STT)

Speak instead of typing — and the **audio never leaves your machine**. Recognition runs an ONNX model inside the local Agent service, so no cloud ASR and no extra API key are needed:

- **Three-part gating**: dependencies (`sherpa-onnx-node`) × models (`online` streaming / `offline` finalize) × the master switch. Only when all three are ready does 🎤 appear at the right of the input box; if any is missing the button is hidden outright rather than failing after a click.
- **Three pacing modes**: Options → Voice → Recognition pacing offers **Instant / Balanced (default) / Precise**. Instant only shows the streaming draft (the behavior before sentence refinement), Balanced refines sentence by sentence as you speak, and Precise drops the character-level draft so text appears when a sentence ends. A change applies to the next recording.
- **Sentence-level live refinement**: the Agent splits sentences with `isEndpoint` plus RMS silence (pure JS, avoiding the silero VAD crash) and once a sentence passes 12s, looks back over the last 2s for the quietest frame as the cut point, then refines each sentence with the offline model and writes it back. The draft on the client is a **sentence table**: replacement is per sentence, and **manual edits lock only that sentence**, so the rest keep refining.
- **Release still re-transcribes for authority**: finalization re-runs the whole clip to correct audio-boundary error, but sentence boundaries come from the per-sentence pass — measured, full re-transcription is marginally better on words (~0.5pp) yet produces noticeably fewer periods.
- **Refinement never delays finalization**: when the queue is full, backpressure drops only sentences that have not started; releasing the key aborts remaining refinement jobs (`shouldSkip`) so the final frame never waits behind them.
- **Never lose the tail**: `Alt+V` wraps up even when focus sits on the page, and `Esc` cancels. The microphone grant must happen in a tab (Chromium will not prompt from a side panel), so the Voice tab offers a "Grant" shortcut.
- **Single-key triggers (opt-in)**: right Alt and right Ctrl can each be enabled under Options → Voice → Quick trigger (both off by default; with both ticked either one fires), while `Alt+V` always works and is unaffected. "Press, then release" counts as one action, and pressing another key while held voids it, so AltGr layouts never misfire. Active in both the side panel and the page, and effective immediately after ticking.
- **Pickable microphone**: Options → Voice → Input device lists every recording device on the machine (Chrome's `default` / `communications` pseudo-devices are filtered out) and defaults to "Follow system default"; a concrete choice captures with `deviceId: { exact }`, and a newly plugged USB / Bluetooth microphone shows up after "Refresh list" or on its own via the `devicechange` listener. If the chosen device disappears, capture falls back to the system default and says so on the recorder strip instead of switching silently. When the list cannot be read it never sits on "Reading device list…": enumeration has a 2.5 s timeout, and the strip tells apart a timeout, an unsupported environment and a missing grant (the latter offers an inline "Grant microphone" action); if enumeration stalls although already granted, the audio service is woken up once and retried.
- **Draft only, never auto-sent**: the recognized text is inserted into the input box and you decide whether to send it.
- **Reliable recorder strip**: 24 volume bars + timer + status text; focus is returned to the input box before the strip is hidden, and `aria-live` sits only on the status text so screen readers are not spammed by the timer.
- **Bounded resources**: 5-minute recording cap, 30-second idle session reclaim, concurrency of 1, automatic fallback to the streaming text when RSS exceeds 3.5GB, and engine unload after 10 idle minutes; offline inference runs on a dedicated worker thread so the Agent's event loop keeps serving.
- **Entry point**: Options → Voice tab (detect / one-click install of dependencies, scan and import model packs, language and master switch). Full setup steps and model pack layout → [`docs/Voice-Input-Local-STT.md`](../Voice-Input-Local-STT.md)

---

### 36. Sidebar Todo List

Items that come up mid-conversation no longer need a window switch — one click on the right entry rail captures them, tracks progress, and hands the list back to the AI whenever you want:

- **Sixth rail entry**: sits alongside Workspace / Bookmarks / Message TOC / Search; a badge on the icon shows the open item count live, visible even with the panel collapsed.
- **Right-edge overlay**: 320px wide over the chat area. On narrow sidebars it caps at `100vw - 60px`, so it never covers the left "running session dock" corridor; stacking inside the rail is explicit, so the todo list stays visible and clickable even when Scheduled Tasks is open at the same time.
- **Bottom hugs the input box**: the panel bottom is anchored 8px above the question input (it is no longer a centred overlay). The available height is computed from "input top minus the top reserve" and written into `--todo-max-h`; the old code used the panel's own bottom edge as the base, which limited the panel by itself and measurably threw away 100px+ (about two rows — with a few items you only ever saw three or four). The `--fit-y` offset now accepts both signs (positive fills a gap downwards, negative backs off upwards), and it is applied without a transition so opening the panel never slides it down a stretch. When the input grows while you type a long draft a `ResizeObserver` lifts the panel out of the way, and if the input cannot be measured it falls back to the rail's bottom reserve while keeping a minimum usable height in short windows.
- **No height jump when switching tabs**: the panel height only ever grows — adding items keeps growing it with the content until it hits the available ceiling (after that the list scrolls), while switching to the Done tab or deleting items keeps the height instead of shrinking. That lock lives only within one open; reopening the panel recomputes it from the content.
- **Enter to add**: press Enter (or `+`) in the top input and the item is created, focus stays put for the next one; adding while the Done tab is open switches back to the To-do tab, so nothing is ever "added but invisible".
- **Two tabs instead of collapsed groups**: To-do and Done render one group at a time, each with its own count. The old collapsed group pushed completed items out of view, so they were effectively undiscoverable. The header reads `1 / 3 done` and appends `· 1 in progress` only when that count is non-zero (zero takes no space), rather than a bare `0 / 3` whose numerator meant nothing.
- **Three states**: the leading status circle cycles Pending → In Progress → Done, and the row `⋯` menu spells the actions out in words (Start / Mark done / Back to to-do) — marking done must not hide behind a click on a circle alone. In-progress rows use a filled dot inside the circle plus a tinted background, so they don't fight the priority bar for the same pixel.
- **Undo and smart restore**: marking a todo done surfaces an inline undo bar in its place for 6 seconds — a long title is absorbed by an ellipsis on the text side and the button refuses to shrink (otherwise two CJK characters get squeezed into a vertical stack); one click puts the item back where it came from instead of at the bottom of the list. Every row in the Done tab has a Restore action whose label names the target — a todo that was In Progress when it finished goes back to In Progress, everything else returns to Pending.
- **Priority bar**: the menu shows four swatches directly (High / Medium / Low / None, current one highlighted) and the 3px bar on the left of a row is the priority — High = `--danger-500`, Medium = `--warning-500`, Low = `--brand-500`, none = no bar. That strip means exactly one thing.
- **External link**: Add/Edit link opens an inline input; Enter attaches it. Only http/https is accepted and a missing scheme is completed to `https://`; an invalid link is rejected at the validation layer instead of being painted on screen and rolled back, with its own "only http/https" message. An attached link renders as a domain chip (a plain button — no `href` in the DOM) and only opens a new tab on click; clearing the input and pressing Enter removes the link; the Cancel button ends the edit on `pointerdown`, so auto-save cannot jump the gun.
- **Inline editing**: title, note, due date and link are all edited in place. Notes save with `Ctrl`/`⌘` + `Enter`, cancel with `Esc`; the due date is day-granular, and overdue rows get a warning tint plus ⏰.
- **Half-typed text survives**: an in-progress title/note/due/link editor is treated as a draft. When another item's add/update/delete triggers a full re-render, the draft value, focus and caret position are restored in place; only save or cancel clears it. Attaching one link shows exactly one toast (browsers fire a follow-up `change` when a re-render removes a dirty input, so it must not save twice).
- **Drag to reorder**: To-do tab only, with a dashed segment showing the insertion point; moving between groups always goes through the status circle or the menu, so a drag can never silently change state.
- **Actions appear on hover**: a row normally shows only the circle and the title — edit / copy / fill-input / more surface on hover or keyboard focus; **while the row is in edit mode (title, note, due date or link), the whole button strip is not rendered at all** — it is an absolutely positioned overlay with a fading backdrop sitting on top of a full-width title input, so the two together used to eat the right end of the field; the buttons come back the moment you save or press `Esc`. Note, due date, link, priority and delete live in the row's `⋯` menu and Clear completed sits at the top of the Done tab. Menus render on a `fixed` layer, size to their longest label and never wrap (no more broken words), and are clamped to the viewport edges with scrolling when they get tall. A menu never draws a separator at its very top — a separator means "there is content above", so a leading one would just be a stray line.
- **Header `⋯` = stats + one export entry + one import entry**: there are only three entries — Todo stats / Export… / Import… — and each carries an icon (mixing icon and icon-less rows leaves the label edges ragged). **Export** opens a single option dialog where the range (All / To-do / Done, each with its item count) and the format (JSON is re-importable, Markdown is for humans) are picked on one screen before anything is written, with filename `ai-helper-todos[-active|-done]-YYYY-MM-DD.ext`; picking an empty range disables the confirm button and says "No todos in this range" instead of producing an empty file — an empty file would overwrite real data on the way back in. The old menu split this into Export all / Export to-dos / Export done and then asked for the format in a second menu: two clicks inside a six-item menu, versus two clicks total (entry + confirm) now.
- **Import: pick the file first, then pick how**: the menu has a single Import… entry; after a file is chosen (only `.json` is allowed and the `cancel` event is handled so the flow can never hang) and parsed, the dialog states "N todos in the file, M in the list now" and offers two modes — **Merge** and **Replace all**. Merge appends only, skips duplicate `id`s and, on a failed write, removes just the items this import added. Replace surfaces its own warning the moment it is selected ("all current todos will be deleted and the N from the file written in, this cannot be undone") instead of stacking a second global confirm dialog, then deletes before writing and **writes the previous data back if the write fails**, so one failed replace can never wipe the list. Empty files and broken JSON are rejected with existing data intact and the toast distinguishes "JSON parse failed" from "unexpected structure" — a broken file never reaches the mode step at all. A successful import switches back to the To-do tab so new items are not invisible.
- **Keyboard shortcuts (Alt + letter, scoped to the focused row)**: `Alt+T` toggles the panel, `Alt+A` focuses the add box, `↑`/`↓` move between rows, `Alt+B` adds a note, `Alt+L` adds a link, `Alt+D` marks done / back to to-do, `Alt+P` cycles priority. All of them are registered in the `Alt+/` shortcut panel, and the row menu also prints an `Alt+D` / `Alt+B` / `Alt+L` / `Alt+P` key cap on the right of each action that has one (items without a shortcut leave the space empty), so you never have to memorise them first. After a full re-render focus returns to the same row, otherwise one arrow key would drop focus onto `body`.
- **Stats view (its own overlay, never squeezing the list)**: Todo stats opens a read-only card — completion rate (large percentage, progress track, N of M done), the four states (pending / in progress / done / overdue, with no highlight when overdue is zero), a seven-day bar chart of completions per calendar day (normalized to the week's max, hover shows "x done · y added"), plus added today / done today / streak / open high-priority count. Close it with `Esc`, a backdrop click or the `×`; the keyboard listener is removed on close. The overlay sits at 10015, below the row menu's 10020, so a menu opening is never covered, and it repaints immediately when the language changes.
- **One item into the prompt box**: only **this** todo becomes a digest (title line plus status/priority/due/notes/link) that is **appended** after the existing draft, so you can press Enter and ask the AI for a plan or a design; the row's inline **copy** button writes the same digest straight to the clipboard for when you would rather not touch the input box (Copy with prompt template has been retired — no prompt template is appended any more). The batch fill was removed: the longer the backlog, the less useful dumping the whole list into the input becomes.
- **Drag a row into the input box**: dropping a todo onto the question input inserts the same digest, ready for a follow-up prompt.
- **Live language switching**: the panel skeleton (title, tabs, placeholders, button tooltips) carries `data-i18n*` and is filled by `applyI18n`, while the JS-built list and stats overlay re-render through `subscribe`, with one more first-paint fallback for ordering — switching language takes effect immediately, with no panel reopen and certainly no extension restart.
- **Dependable persistence**: data lives in the IndexedDB `todos` store (DB v7), plus a 90-day completion log in `chrome.storage.local.todoStatsLog` (`{ 'YYYY-MM-DD': { added, done } }`, read-modify-write serialized, pruned by day, failures swallowed so they never block the todo flow). Updates are optimistic — the UI changes first, writes are serialized so concurrent edits cannot clobber each other's snapshot, and a failure rolls back only that one item (leaving successful writes intact), broadcasts the rollback so the UI tells the truth, and shows a "save failed" toast instead of failing silently. Every write returns `{ok, reason}` (invalid status / invalid link / save failed / missing item), and anything that fails validation never enters the optimistic update at all.

### 37. Session Archive Area & Running-Session Dock

Too many open sessions create two kinds of noise, each with its own answer: sessions you no longer prompt in but cannot bring yourself to delete need a way to leave the screen, and when several tasks run at once you should not be hunting through tabs.

**Archive area (leaves the view — it does not delete data)**

- **Only the visibility changes**: archiving sets `session.archivedAt`; messages, workspace binding and ReAct checkpoints are kept untouched. `loadSessions()` filters archived sessions out by default and only returns everything with `{ includeArchived: true }`.
- **Hidden consistently in all three places**: the tab bar, the "All sessions" dropdown and global message search (via `db.searchActiveSessionsMessages` plus the search panel's `visibleSessions`) never show an archived session, so nothing is "findable in search but missing from the tabs".
- **The entry costs no permanent space**: `Archive area (N)` at the bottom of the "All sessions" panel opens a full-screen archive panel layered above the session list, grouped by archive time and searchable. Clicking a row restores it and switches in; hovering reveals Restore / Delete permanently.
- **All three archive entry points** (row button, tab context menu, archive panel) route through one `archiveSessionFlow`, and **archiving is refused while a session is running or has queued work** (`isSessionArchivable`) with the reason stated — a session that is still writing results must not be hideable.
- **Archiving the active session switches away automatically** to the most recently updated session (or creates one when none is left); otherwise you would be sitting on a session the tab bar no longer shows. `switchToSession` also un-archives on demand, since bookmarks, legacy entry points and scheduled tasks can all address an archived session directly.
- **Delete permanently** reuses the normal deletion cleanup (queue entries, attachments, completion markers, checkpoints) behind a confirmation that spells out that messages and run logs are unrecoverable.
- **Scheduled tasks self-heal**: `scheduler.resolveHostSession` treats an archived host session as unavailable and rebuilds a dedicated one, so results never go into a session the user cannot see.

**Running-session dock (`src/side_panel/session-dock.js`)**

- **No second source of truth**: the dock creates no run state of its own, it only consumes existing signals — the background `QUERY_SESSION_RUNNING` reply (authoritative) plus `generatingSessionIds` / `pendingCallApiSessionIds`, `completedSessionIds`, the queue store, `EXECUTION_STATUS_UPDATE` and `SCHEDULED_TASK_RUN_STATE`. It can therefore never claim "running" after the background already stopped.
- **Three-state chips** (26px, never for the current session): running = brand colour with a breathing halo and a rotating outer arc, tooltip "Running: Write · sub-task 2/3"; queued = amber with a count badge; done = green ✓ with a one-shot pulse and the `HH:mm` finish time.
- **The tooltip's primary line is your question, not the session title**: it prefers the queued prompt text, then the last user message in that session (read from IndexedDB, since the in-memory snapshot can be a round behind), falling back to the title only when neither exists. The title appears as a secondary line only when it is not the same sentence as the question.
- **Clicking a chip opens the session *and* jumps to that round's question**: `focusMessageInView` scrolls it to the top (`instant`, `block: 'start'`) and reuses the existing `bookmark-highlight` flash for 2 seconds instead of inventing a third highlight. It targets the question rather than the answer, because the answer keeps growing during execution and would land half off-screen. Queued prompts are not in the database yet and title-fallback entries have no node, so in those two cases it **does not fake a location** and just restores the usual scroll position.
- **Done chips do not disappear on their own** (auto-dismissal would throw the notification away): clicking into the session removes them, and the hover `×` appears only for done and stale entries — putting an `×` on a running chip reads as "cancel this task". Dismissal persists and is cleared automatically the next time that session starts running.
- **`+N` collapse when they do not fit**: the rail occupies at most 8 slots — beyond that it renders 7 entries plus a `+N` chip, and the scrolling lives in a normal-width (220px) overflow overlay (a scrollbar in a 26px chip column is unusable). It opens on hover/focus, pins on click, closes on `Esc`. Groups sort newest-first so what gets collapsed is always the oldest.
- **Stale downgrade when state wedges**: `isEntryStale` requires all three conditions (phase is `running`, the authoritative background set no longer recognises the session, and more than 90s since the last `EXECUTION_STATUS_UPDATE`), then greys the chip out, stops the animation, changes the tooltip to "status may be stale" and exposes the `×` as "remove stale entry". With no time baseline at all it never flags — under-reporting beats lying.
- **Position and make-way**: chips stack down from the top of the chat area along the left edge (the vertical centre is already occupied by the message-jump hot zone `.chat-nav-hotzone`), and `.chat-container` gets a 34px left corridor so the layout shifts instead of the chips floating translucently over the text.
- **Performance and accessibility**: calibration pauses while the panel is hidden and resumes immediately on return; `EXECUTION_STATUS_UPDATE` arrives dozens of times per round, so rendering is debounced at 250ms. Chips are real `<button>`s (Tab-able, Enter-able) whose `aria-label` carries the question; all three state colours take the `-700` / `-strong` ramp to clear 4.5:1 on their soft background; `prefers-reduced-motion: reduce` drops the breathing, rotation and pulse but keeps a static outline.
- **User-bubble legibility**: the bubble body is white text on `--brand-fill` (the brand *solid fill* token, contracted to keep white text AA) rather than `--brand-500`, measuring **5.59:1 light / 4.77:1 dark** — both past WCAG AA. Its highlight pulse uses a ripple-only variant, because the generic pulse's `inset` glow would lighten the layer under the text below AA mid-animation. `scripts/theme-contrast-check.py` gates that invariant for both the light and dark blocks.

---

### 38. Goal Mode: drive a task to completion unattended

An ordinary task is ask-once / answer-once. Goal mode turns one task into a session-level **goal** that the engine keeps pushing forward on its own, so you do not have to confirm every step.

- **Entry and states**: the 🎯 chip sits to the right of the Tools toggle in the input area (deliberately placed after capability selection — do not move it back). Once lit, the next message you send becomes the goal. The goal bar shows the state (active / paused / achieved / unmet / budget-limited / cleared), `Tried N times` (plus `N left` once five or fewer remain), the attachments the goal depends on and the number of added constraints, with Edit / Pause / Resume / Clear actions.
- **Independent evaluation, no second model**: after the model declares completion, one **short standalone call** goes to the current session model (temperature 0, `maxTokens` 600, **no tools**) returning a single JSON verdict — `met` / `unmet` / `impossible`. On `unmet` the closing statement is committed to history, a correction instruction is appended, and the loop continues (**the checkpoint is never cleared**); on `met` the goal becomes "achieved"; on `impossible` it is reported honestly as "unmet" and never dressed up as success.
- **Four gates**: turns (finalize attempts are fixed at 20; a "turn" is one closing attempt, not one API round trip — hitting the cap and pressing Resume grants another 20), time (follows the overall loop timeout instead of keeping a second clock), stall (three consecutive unmet verdicts with no successful tool call → pause), and loop detection (reuses `loop-detector`). An evaluator failure counts as unmet but **does not burn the turn budget**; two consecutive failures pause outright, so a broken evaluator can never keep re-running forever.
- **Approval boundary for unattended runs**: starting a goal pre-grants task-level approval (equivalent to the user clicking "allow for this task"), shown as a "🔓 sensitive actions auto-approved" badge on the goal bar that can be revoked with one click. Agent-side denylisted commands are refused regardless of any switch, and the refusal tells the model that retrying, rewording, splitting or piping will not pass. `clarify_question` is **removed from the tool set**: a dialog would only sit until it times out, so the model must decide on ambiguity itself and record the decision in its working notes.
- **Approval only comes from the panel switch**: goals created by intent detection (`createdBy='intent'`) always have `autoApprove: false` — otherwise a prompt injection on a page could dismantle the user's safety gate. Pausing, clearing or revoking approval withdraws the grant immediately, and a `finally` block sweeps it again. Pause stops the *next attempt*: while 🎯 is still lit, sending a message revives the goal; with the chip off you must press Resume.
- **Attachments are remembered**: the goal keeps a dependency list (images / files / pages / knowledge bases, at most 12 entries, names only — never the content). The anchor names each kind and explains why it decays, and asks the model to write the list into notes before starting; the evaluator is likewise told to list unverified attachments under `missing` rather than trusting the closing statement. Images pasted straight into the chat stay re-readable from round 2 via `read_image(file="chat-images", image=N)`.
- **Semantics and persistence**: further messages in the session **accumulate constraints** instead of replacing the goal (only an explicit Edit replaces it, and the attachment dependencies survive). Three layers: the checkpoint scene (authoritative for resume, peers with `taskState` / `notesState`) → the `chrome.storage.local.sessionGoals` mirror (300ms debounce, last 50 sessions only, best-effort flush in `onSuspend`, hydrated on cold start) → the panel snapshot. With the master switch off the background refuses to create goals and says why, so "the switch is off but a goal was still created" cannot happen.
- **Objective evidence**: when the goal carries `doneCriteria` they are handed straight to the completion verifier (DOM assertions plus command exit codes) and the hard evidence goes into the evaluation prompt; missing evidence is **never** converted into "not achieved" and can only be reported as pending confirmation.
- **Visible in the execution log**: every evaluation lands in that session's execution log as `nodeType:'reflection'` with a custom node name (🎯 goal evaluation 3/20) — no renderer changes needed.
- **Only two switches**: the master switch (the single whole-pipeline rollback) and intent detection (a zero-token deterministic regex that recognizes "run in goal mode until done" and turns the goal on for that round, with a revocable toast; weak phrasings only hint and never turn it on for you). Turn budget, time budget, stall threshold, evaluator failure cap and objective verification are fixed internal defaults — users cannot predict the consequences of changing them and a wrong value fails silently.
- **Deliberately not done**: tiered confirmation dialogs (a goal exists precisely because nobody is watching — a dialog would just time out into a refusal, and real danger is refused by the denylist), cross-session goal ownership and alarm-driven overnight resumption (highest risk, parked for P2), and a `/goal` slash command (`/` is already taken by the prompt picker).
- **Close button**: the goal bar carries a direct "Close" action to end goal mode without going through the Clear confirmation.

### 39. Git Source-Control Panel (SCM)

A **File / Git** view switch on the workspace panel opens an in-sidebar Git workflow — no need to switch to a terminal. Requires the local Agent and a detected Git repository in the working directory; when none is detected, a "recheck" entry clears the cache and re-probes (and never leaves the button stuck on "checking…").

- **Two tabs**: *Changes* (staged / unstaged grouping, list / tree toggle, stage-all / unstage-all) and *History* (commit list; search by message / author / hash; author filter; paginated load-more; expandable search conditions).
- **Full branch lifecycle**: switch (local / remote grouping with search), create-and-switch, a manage dialog (switch / merge into current / rename / delete, with actions tucked into a "more" menu to avoid overflow), set / unset upstream, delete remote branches; merge supports `--no-ff` and squash (stage-only, no auto-commit), and deleting an unmerged branch requires forced confirmation.
- **AI-generated commit messages** (`src/side_panel/commit-message-generator.js`): reads the current diff and model config, calls chat completion to produce a Conventional Commits message, and fills the commit input; committing with nothing staged auto-stages.
- **History signatures & right-click actions**: commits show a GPG signature badge (signed / bad signature / unverified); right-click on a history commit or file change supports revert (creates an inverse commit) and cherry-pick into the current branch.
- **Ignore rules / Stash / repo maintenance**: visual add/remove + raw edit for `.gitignore`, plus local ignore rules (`.git/info/exclude`, machine-only, not committed); stash, pull/push; "repo maintenance" covers **reflog recovery** (search / paginate / reset here / create branch / view), **tag management** (create / push / delete / search & paginate), **worktrees** (add / remove / prune / lock & unlock), and **edit remote URL**.
- **Discovery & memory**: repo discovery uses a TTL cache (`agent/src/git.js` `isGitAvailable`) so switching directories doesn't re-probe on cache hits; the workspace panel remembers each session's last view (File / Git) and selected repo, restoring them when you switch back; breadcrumbs support `Ctrl` / `⌘` + click to copy that level's path.

### 40. Session Recycle Bin (soft delete + 30-day expiry)

Deleting a session is no longer permanent — it is a soft delete into a recycle bin, guarding against accidental deletion. Semantically distinct from the archive area (which keeps sessions forever).

- **Soft delete**: deletion writes `deletedAt`; messages / checkpoint / working-directory binding are kept; sessions with still-running jobs are counted to avoid deleting an in-flight session.
- **Recycle bin**: a new entry in the "All sessions" panel lists trashed sessions by deletion time, computing remaining days (expires today / N days left); clicking a row restores and jumps into it; single permanent delete and empty-bin are available, all with confirmation and toasts.
- **Auto-purge on expiry**: `src/background/session-trash-sweeper.js` `purgeExpiredTrash` runs on startup and on a timer, physically removing trashed sessions older than 30 days.

### 41. First-use Onboarding Wizard & Unconfigured-Model Guidance

- On first use with no model configured, an onboarding wizard (`src/side_panel/onboarding-wizard.js` / `onboarding-core.js`) guides the user through API key / model / endpoint setup; with no model configured the chat entry shows explicit guidance instead of failing silently.
- The wizard is width-limited and centered, with an explicit close button in the top-right (clicking the mask does not auto-close, preventing accidental dismissal that is hard to recover).

### 42. Interactive Sidebar Terminal

- A real PTY in the sidebar: `@xterm/xterm` + `addon-fit` on the front end, `@homebridge/node-pty-prebuilt-multiarch` in the Agent, WebSocket transport — `vim` / `top` work.
- Multiple tabs (rename / create / close) and a terminal context menu (copy / paste / select all / clear); `Cmd/Ctrl+C` copies with a selection and `Cmd/Ctrl+V` pastes (bracketed paste, not executed line by line).
- Backoff auto-reconnect after an Agent drop, working-directory cache invalidated on session switch, optional entry, on-demand dependency install.

### 43. External Task Open API & Inbox

- `/open/v1` (submit / detail / list / cancel / capabilities) and `/api/ext` (extension side); tasks are file-backed, pending expire in 7 days, terminal states are kept 7 days, at most 50 pending per key.
- Install-level `identityId` separates devices sharing one extension ID; keys are identity-bound and revocable; callbacks use HMAC-SHA256 with exponential backoff and SSRF protection, and the query endpoint is authoritative.
- Inbox: 30-second polling, desktop notifications, manual run (new / current session, optional provider), reject and result write-back, key management, search / sort / filter, sync-now and badge; retry failed or expired tasks.

### 44. Project-Level Assets & Project Prompts

- A `.ai-helper` project directory holds prompts, rules, preset commands and skills, loaded per session working directory.
- "Project preset commands" are renamed **project prompts**; `commit-message.md` defines AI-generated commit message style.
- Zip project-skill import, with directory-based duplicate detection.

### 45. Web Search

- `web_search` supports Tavily / Brave / Serper / SerpAPI / Bocha / Zhipu / DeepSeek / SearXNG and custom endpoints; results are untrusted external content.
- Each provider's key is stored separately; the tool is not registered until a provider is configured.

### 46. Selection Enhancements

- Add-to-chat, one-turn model/agent override, a pinned footer in the menu, multi-turn overlay history with image editing and per-turn token usage, trimmed context, saved Q&A, and a master switch to disable selection features.

### 47. Voice Reading & Follow-up Suggestions

- Voice reading via the Web Speech API with chunking, play / pause / resume, auto-stop on session switch and layout adaptation.
- Follow-up suggestions with click-to-send or fill-the-box, shuffle, persistence and an on/off switch.

### 48. Session Efficiency & Panels

- `Alt+W` session switcher, `Alt+Q` close, `Alt+Shift+F` in-session find, session favorites, session artifacts drawer, collapsible date groups.
- Six panels float and resize; double-click a title bar for full screen; detached windows no longer steal focus.
- Consecutive tool calls reuse the card title for round status instead of inserting a dedicated row.

### 49. Tool Governance & Usage Stats

- Action-level parallelism for read-only actions; serialized writes.
- Unified `makeErrorResult` with codes and retryability.
- Tool usage stats panel (calls / success rate / average duration, `src/background/activity-store.js`).

## Built-in Tools (48 Configurable + MCP Dynamic Extensions)

### Content Extraction (7)
| Tool | Description |
|------|-------------|
| `page_content` | Get page content in multiple formats (text/html, supports cross-tab extraction) |
| `extract_data` | Extract structured data (table/links/forms/images/metadata, supports cross-tab) |
| `query_elements` | Extract interactive elements as a tree snapshot (recommended; returns stable ref ids for interact_element / fill_form — open overlays lifted to the top, paginate with page/hasMore, visible iframes included as [frame #N] blocks with globally valid refs, frames:"none" for top frame only, re-query after page changes, supports countOnly mode) |
| `search_in_page` | Regex search page text (with highlight support) |
| `iframe_content` | Get iframe content (same-origin, nested support) |
| `scroll_collect` | Scroll and collect long content (dedup aggregation) |
| `read_image` | Deep-read a single image and return the vision model's analysis (one of three sources: an image extracted from a document attachment, an image file in the Agent working directory, or an image pasted into the chat; pasted images ship only once, so re-read them here) |

### Page Interaction (5)
| Tool | Description |
|------|-------------|
| `interact_element` | Page element interaction (click/hover/type input, supports ref/text/selector positioning, ref preferred) |
| `scroll_to` | Scroll to position/element/text (with alignment options) |
| `wait_element` | Wait for element appear/disappear (strict visibility check) |
| `wait_navigation` | Wait for page navigation (load/domcontentloaded/networkidle) |
| `handle_dialog` | Handle page dialogs (alert/confirm/prompt); pre-arm accept/dismiss before triggering an action |

### Form & Input (4)
| Tool | Description |
|------|-------------|
| `fill_form` | Batch form filling (fields accept ref/selector locating, supports rich text editor/contenteditable) |
| `keyboard_input` | Keyboard input (bypasses React controlled components) |
| `file_upload` | File upload (DataTransfer injection) |
| `select_dropdown` | Dropdown selection (native select + custom components, supports ref positioning) |

### Tab Management (2)
| Tool | Description |
|------|-------------|
| `manage_tab` | Tab management (open/switch/close/back/forward/reload operations) |
| `list_tabs` | Get all tab list |

### Bookmarks & History (1)
| Tool | Description |
|------|-------------|
| `search_browser_data` | Search browser bookmarks and history |

### Storage Management (2)
| Tool | Description |
|------|-------------|
| `manage_cookies` | Cookie management (CRUD + bulk clear by domain, requires confirmation) |
| `manage_storage` | localStorage/sessionStorage management (clear requires confirmation) |

### Network Request (2)
| Tool | Description |
|------|-------------|
| `fetch_url` | HTTP requests (timeout, retry, exponential backoff, AbortSignal cancellation) |
| `web_search` | Web search (requires a configured provider: Tavily / Brave / Serper / SerpAPI / Bocha / Zhipu / DeepSeek / SearXNG / custom endpoint; results treated as untrusted external content) |

### Media & Output (5)
| Tool | Description |
|------|-------------|
| `capture_page` | Page screenshot (download/visual analysis/download+analysis three modes, viewport only) |
| `clipboard` | Clipboard operations (copy/paste/get page selection) |
| `qrcode` | Generate QR code (QRCode library + Canvas fallback) |
| `download_file` | File downloads and download management (start/list/status/cancel; start requires confirmation) |
| `notify` | Desktop notifications |

### Debug & Dev (2)
| Tool | Description |
|------|-------------|
| `inject_css` | Modify page appearance (inject stylesheet / inline style / highlight text) |
| `debug_page` | Advanced page debugging over Chrome DevTools Protocol (attach → operate → detach): native input events, XHR/fetch interception, console recording (including uncaught exceptions), page-context evaluation, full-page screenshots, device emulation |

### AI Collaboration (10)
| Tool | Description |
|------|-------------|
| `clarify_question` | Show clarification dialog (suggestions, countdown, audio alert; concurrent requests queue and show one at a time) |
| `plan_task` | Complex task decomposition planner (parallel/sequential/conditional) |
| `preview_ui` | UI prototype preview & management (preview/get actions) |
| `search_chats` | Search chat memory (current session / all history sessions) |
| `dispatch_task` | Dispatch subtasks to sub-agents (supports parallel dispatch) |
| `manage_agent` | Manage paired agents (query status, switch agent) |
| `exec_log` | Extract historical execution logs, analyze success paths and failure lessons |
| `take_note` | Keep a short working note (decision / finding / constraint / blocker) that survives compaction via an anchor message |
| `manage_todo` | Todo list management (add / update / complete / delete / query with priority, due date, note and link) |
| `manage_schedule` | Scheduled-task management (one-shot / interval / Cron; create, enable, run now, view history) |

### Agent (4) — Requires Agent Service
| Tool | Description |
|------|-------------|
| `agent_file` | File operations (read/write/list/delete/download/trash_list/trash_restore, path sandbox) |
| `agent_exec` | Execute terminal commands (black/gray/white-list three-tier security, force/timeout) |
| `agent_search` | Search files (by filename or content, fd/ripgrep accelerated) |
| `agent_skill` | Skill loading and execution (load/run actions) |

### Long-term Memory (1) — Requires Agent Service
| Tool | Description |
|------|-------------|
| `agent_memory` | Unified memory management. store=CRUD, recall=keyword search, manage=review & compact, distinguished by action parameter |

### Knowledge Base RAG (3) — Requires Agent Service with RAG enabled
> Dynamically registered only when the knowledge base is enabled in Options and the Agent-side RAG dependencies are available.

| Tool | Description |
|------|-------------|
| `knowledge_search` | Search knowledge base content (optionally scoped to a collectionId, or cross-collection; disabled collections are excluded from autonomous search) |
| `knowledge_ingest` | Ingest text / local files / URLs into a knowledge base (with metadata) |
| `knowledge_list` | List available knowledge bases and their document counts |

### MCP Tools (Dynamic Extension)
When connected to third-party MCP servers, tools are automatically registered. Quantity depends on connected MCP Servers.

### Sensitive Tool Security Confirmation

The following tool operations show a confirmation dialog before execution (**5-minute timeout auto-reject**, gated by the `reactConfig.toolConfirmationEnabled` master switch; when off, sensitive operations run without asking):

- `manage_tab` (close action), `download_file`, `manage_cookies`, `manage_storage` (clear action)
- `agent_file` (delete action), `agent_exec`

> 💡 **Queuing & when the clock starts**: parallel subtasks can raise several confirmations / clarifications at once. Both dialog kinds share a **single-modal gate** and are displayed **one at a time in FIFO order** (the visible dialog tells you "+N other waiting"), so one dialog can no longer cover another one's buttons. The timeout countdown only starts once an item is **actually displayed** — queued requests burn no time, so you can never be denied without ever seeing the dialog. If the side panel is closed or the dialog cannot be delivered, the operation fails **closed** immediately instead of waiting out the 5 minutes.

Agent command execution three-tier security:
1. **Blacklist** (always blocked): `rm -rf /`, `mkfs.*`, fork bombs, curl-to-shell pipes, etc.
2. **Graylist** (requires confirmation): `sudo`, `npm install -g`, `chmod -R 777`, `git push --force`, etc.
3. **Whitelist** (auto-allowed): Regular commands

---

## Tech Stack

| Technology | Description |
|------------|-------------|
| Vite + @crxjs/vite-plugin | Build toolchain, ES Modules, dev HMR |
| Manifest V3 | Latest Chrome extension protocol |
| Service Worker | Background process, API calls and tool execution |
| Side Panel API | Chrome 114+ side panel |
| Content Script | Page injection, DOM operations |
| Offscreen Document | MV3 clipboard operations compatibility layer |
| IndexedDB | Session/prototype/token stats/scheduled task persistence |
| chrome.storage.local | Config storage, agent definitions |
| chrome.storage.session | Cross-restart message recovery, background task persistence |
| chrome.notifications API | Desktop notifications (completion / scheduled / interaction) |
| chrome.alarms API | Scheduled task scheduling (auto re-hydration after SW restarts) |
| chrome.debugger API | CDP screenshot/PDF export/page debugging (debug_page) |
| OpenAI Compatible API | LLM calls (with Vision), default DeepSeek V4, streaming support |
| marked.js | Markdown rendering engine |
| mermaid.js | Diagram rendering engine |
| QRCode.js | QR code generation (Canvas fallback) |
| pdfjs-dist | PDF text extraction |
| mammoth.js | Word .docx text extraction |
| SheetJS (xlsx) | Excel .xlsx/.xls text extraction |
| Web Speech API | Text-to-speech |
| sherpa-onnx (ONNX Runtime) | Local speech recognition (optional dependency, installed on the Agent side; audio never leaves the machine) |
| EyeDropper API | Color picker |
| Navigation/Performance API | Performance auditing |
| Node.js (Agent) | Local file/command service, skill system, MCP protocol |
| WebSocket (Agent) | Real-time command output streaming |
| MCP Protocol | Model Context Protocol, extending third-party tools |

---

## Agent Service

The extension can optionally pair with a Node.js agent service, providing file system, terminal command, Skill, MCP, and file upload capabilities beyond the browser sandbox.

### Agent Architecture

```
┌─────────────────────────────────┐
│   Chrome Extension (Background)  │
│   local-agent-client.js          │
│   HTTP REST + WebSocket          │
└──────────────┬──────────────────┘
               │ 127.0.0.1:18910
               ▼
┌─────────────────────────────────┐
│   ai-helper-agent (Node.js)      │
│   ├── HTTP API                   │
│   │   ├── /api/fs/* (File CRUD)   │
│   │   ├── /api/files/upload       │
│   │   ├── /api/exec (Cmd Exec)    │
│   │   ├── /api/status (Health)    │
│   │   ├── /api/pair (Pair Auth)   │
│   │   ├── /api/logs/query (Logs)    │
│   │   ├── /api/shutdown (Graceful)│
│   │   ├── /api/skill/* (Skills)   │
│   │   ├── /api/mcp/* (MCP Mgmt)   │
│   │   ├── /api/rag/* (Knowledge)  │
│   │   ├── /api/asr/* (Speech)     │
│   │   └── /api/memory/* (Memory)   │
│   ├── WebSocket (Cmd Output Stream)│
│   ├── Skill System                  │
│   │   ├── Workflow Skill Executor   │
│   │   └── Agent Skill Loader        │
│   ├── MCP Protocol Extensions      │
│   │   ├── MCP Client Management    │
│   │   └── JSON-RPC 2.0             │
│   ├── Local RAG Knowledge Base     │
│   │   ├── Vector + Keyword Search  │
│   │   └── Dependency Auto-recovery │
│   └── Security Layer               │
│       ├── Bearer Token Auth         │
│       ├── Path Sandbox (realpath)   │
│       └── Cmd Black/Gray/White-list │
└─────────────────────────────────┘
```

### Agent Core Features

- **Rich CLI Commands**: Supports `start`/`stop`/`restart`/`status`/`paircode`/`config` commands, with `aha` quick alias
- **Background Daemon Mode**: `start --background` / `-b` background startup mode, terminal returns immediately, non-blocking
- **Process Management**: PID file management, process-tree tracking & retrieval (full-chain cleanup for commands), graceful shutdown, prevents duplicate startup
- **Pairing Auth**: 6-digit dynamic code + extensionId pairing, generates Bearer Token
- **Path Sandbox**: `realpathSync` resolves symlinks, prefix-matches whitelisted paths
- **Command Security**: Environment variable whitelist (~40 vars), `TERM=dumb` disables interactivity
- **Script Protection**: Written `.sh`/`.py`/`.js` etc. auto-strip execute permissions
- **Size Limits**: 10MB request body, 50MB per file
- **File Trash Bin**: Deleted files default to soft delete to `~/.ai-helper-agent/.trash/`, 7-day auto-cleanup, supports restore
- **Online Update**: Supports online restart and auto-update Agent via API (`/api/agent/restart`, `/api/agent/update`)
- **Multi-format Preview**: Server-side supports xlsx parsing preview, browser-side supports PDF/Word/image preview
- **Audit Logging**: Dual-channel output (terminal formatted + file JSON Lines), named by date, retained by file count (the most recent `MAX_LOG_FILES = 30` files; any file over `MAX_LOG_SIZE = 10MB` is also pruned)
- **Multi-level Robustness Protection**: Request-level exception capture, URL parsing protection, global fallback, file I/O protection, process management protection
- **Fast Search**: fd (filename) + ripgrep (content) native acceleration, auto-falls back to Node.js implementation when unavailable
- **Local RAG Knowledge Base**: Dependency auto-check/install & startup auto-recovery; vector + keyword hybrid search (mixed Chinese/English keywords supported); disabled collections are excluded from autonomous search but remain available for @ manual reference
- **Concurrency Safety**: Disk write mutex, graceful shutdown prevents double-close
- **Config Caching**: mtime detection, avoids redundant disk reads

### Skill System (Agent-side)

| Type | Definition Format | Execution | Purpose |
|------|-------------------|-----------|---------|
| **Workflow Skill** | JSON/YAML | Direct execution | Automated workflows, step-by-step execution with conditional skipping |
| **Agent Skill** | SKILL.md | AI autonomous invocation | Knowledge distillation, triggered in conversation |

Import methods: JSON upload / Online Markdown writing / Zip packages (with resources) / URL download

### MCP Protocol (Agent-side)

- **MCP Client**: JSON-RPC 2.0 based, stdio transport
- **Auto Discovery**: Auto-fetches tool list on connection
- **Multi-Server**: Multiple servers simultaneously, tools auto-merged
- **Dynamic Injection**: Auto-syncs latest tool list before each inference cycle

### Starting the Agent

```bash
# Option 1: Global install (recommended)
npm install -g ai-helper-agent
ai-helper-agent start              # foreground start, real-time logs
ai-helper-agent start -b           # background daemon mode
aha start -b                        # quick alias: aha

# Option 2: Local development
cd agent
npm install
npm start
# Default listening on 127.0.0.1:18910
```

**Common Commands:**

| Command | Description |
|---------|-------------|
| `ai-helper-agent start` / `start -b` | Foreground / background start |
| `ai-helper-agent stop` | Stop running Agent |
| `ai-helper-agent restart` / `restart -b` | Restart service |
| `ai-helper-agent status` | Check running status |
| `ai-helper-agent paircode` | View pairing code |
| `ai-helper-agent config` | View current config |

Enter the pairing code shown in the terminal on the extension options page's "Agent" tab to complete connection.

---

## Getting Started

### Install (Recommended)

One-click install from the [Chrome Web Store](https://chromewebstore.google.com/detail/ai-helper-%E7%BD%91%E9%A1%B5%E6%99%BA%E8%83%BD%E5%8A%A9%E6%89%8B/fnolhphogjkdcmnecpeckhjoeofldiac) (click "Add to Chrome") or the [Microsoft Edge Add-ons store](https://microsoftedge.microsoft.com/addons/detail/ai-helper-%E7%BD%91%E9%A1%B5%E6%99%BA%E8%83%BD%E5%8A%A9%E6%89%8B/kabhmgfbkhpbfhhnokaafhkdbckeipcl) (click "Get").

Alternatively, download the latest auto-built package `ai-helper-*.zip` from [GitHub Releases](https://github.com/xiweicheng/ai-helper/releases/latest), extract it, then open `chrome://extensions/`, enable **Developer mode**, click **Load unpacked**, and select the extracted folder (for other Chromium browsers).

### Development Mode

```bash
npm install
npm run dev
```

In Chrome:
1. Open `chrome://extensions/`
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Select the project `dist` folder
5. Source changes auto-reload the extension

### Production Build

```bash
npm run build
# Or silent build (outputs only on failure)
npm run build:silent
```

Build output in `dist/`. `scripts/fix-build.js` auto-fixes path issues and renames hashed filenames.

### Configuration

The Options page has 7 tabs: Basic, ReAct, Toolbar, Agent, Toolbox, Knowledge Base, and Memory (Reflection and completion-verification settings now live inside the ReAct tab).

1. Right-click extension icon → **Options**
2. **Basic**: Pick UI language and theme (Light / Dark / System), enter provider profile and API Key / API Base URL / Model; optionally enable image recognition, completion feedback, and desktop notifications
3. **ReAct**: Adjust inference loop parameters and streaming output, and configure reflection (post / sub-task) plus objective completion verification
4. **Toolbar**: Manage the selection floating toolbar (tool list, ordering, domain blocklist)
5. **Agent**: Pair with the local agent service
6. **Toolbox**: Manage MCP servers and Skills
7. **Knowledge Base**: Create / import knowledge bases (requires Agent-side RAG dependencies); the document dialog adds a sticky search bar and source filter (file / web / text, by name, original file name and source URL), and previews reuse the chat panel Markdown pipeline (code-block copy, table export, Mermaid)
8. **Memory**: Configure long-term memory semantic vectors (requires a connected agent)
9. Start chatting in the side panel

---

## Configuration Reference

The Options page has 7 tabs: Basic, ReAct, Toolbar, Agent, Toolbox, Knowledge Base, and Memory (Reflection and completion-verification settings now live inside the ReAct tab).

### Basic Settings (Basic tab)

| Parameter | Description |
|-----------|-------------|
| UI Language | Switch between Chinese / English instantly |
| UI Theme | Light / Dark / System via a segmented control, applied instantly and synced across pages (also cycleable from the side panel "More" menu) |
| Provider Profile | Multiple profiles with independent API Base / API Key / model lists; new, save-as, rename, delete; switching takes effect immediately |
| API Base URL | API endpoint URL (pick from dropdown or type; custom addresses supported) |
| API Key | OpenAI-compatible API key (required) |
| Model Name | Dropdown selection + "Fetch from API" to pull the provider's model list; add custom models with context window |
| Image Recognition | Global toggle; independent Vision API Base / Key / Model (empty = reuse main config) |
| System Prompt | Custom system prompt (with reset button) |
| Completion Feedback | Sound (distinct success/failure effects), confetti (success only), completion/failure desktop notifications, scheduled task desktop notifications |
| Interaction Reminder | Desktop reminder when AI needs confirmation or clarification |
| Message Timestamp | Show the ask time below user message bubbles |
| Side Panel Scope | Global mode (shared across the window) or tab-specific mode (follows the tab) |
| Tab Grouping | In tab-specific mode, group tabs that opened the side panel into a colored tab group |

### ReAct Settings (ReAct tab)

| Parameter | Default | Description |
|-----------|---------|-------------|
| Loop Timeout | 4h | The **only** adjustable timeout in the ReAct tab: a 28-stop slider (10min–24h, hourly from 1h); drag to change, applies on release. The 10-minute floor aligns with the tool timeout. Hitting the limit no longer kills the task — it soft-lands into a "partially completed + what remains" report and keeps the checkpoint for resuming |
| Sensitive Op Confirmation | On | Confirmation dialog for sensitive operations (tool calls, command execution); disabled = auto-allow |
| Execution Log | On | Show the "Execution Log" button under messages for API/tool details |
| Streaming Output | On | Token-by-token rendering + live Agent command output; disable as fallback for compatibility issues |
| Expand Tool Cards in Stream | Off | Tool cards expand by default when enabled |

Note: user clarification time does not count toward the loop timeout (timer pauses); API retry (3 attempts, exponential backoff) and tool preselection (off by default, only above 10 tools) is a built-in strategy — no configuration needed. **Max iterations 2000, API timeout 5min, tool timeout 10min, and clarification timeout 5min are internal fixed values with no UI** (tool timeout aligns with the Agent-side total-budget cap; the round count is a deterministic fuse against "fast but spinning").

### Reflection & Completion Verification Settings (inside the ReAct tab)

| Level | Default | Description |
|-------|---------|-------------|
| Reflection Master Switch | On | Globally controls all reflection |
| Post-Reflection | On | Assesses final result quality after the loop; auto-revise or re-execute below threshold |
| Sub-task Reflection | Off | Independent assessment of decomposed sub-tasks (advanced feature) |
| Completion Verification | Off | Objectively gathers evidence for `plan_task` sub-task `doneCriteria` (real DOM / command evidence), complementing subjective reflection self-scoring |
| Auto-rerun | Off | Revealed only when Completion Verification is on; four gates drive unmet sub-tasks back through re-execution |

> The reflection and completion-verification sub-switches both live inside the same ReAct tab panel, toggled via `display`-based visibility; the tool-level reflection toggle has been removed — tool-result quality feedback is now handled automatically by the zero-cost inline "Tool Observation Hint" rule, with no configuration needed.

### Goal Mode Settings (inside the ReAct tab, two switches)

| Parameter | Default | Description |
|-----------|---------|-------------|
| Goal mode | Off | Master switch; when on, 🎯 appears in the input area. With it off the engine neither evaluates nor re-runs and the background refuses to create goals; stored goal scenes are kept and resume once you turn it back on |
| Intent detection | On | Deterministic pre-send regex (zero tokens): saying "run this in goal mode" turns the goal on for the round with a revocable toast; **goals detected this way never auto-approve sensitive actions** |

Note: turn budget (20), time budget (follows the overall loop timeout), stall threshold (3), evaluator failure cap (2) and objective verification (always on) are fixed internal defaults with no UI — users cannot predict the consequences of changing them and a wrong value fails silently. Pressing Resume after hitting the cap grants another 20 attempts, so the runtime window already exists.

### Voice (Local STT) Settings (the "Voice" tab)

Only expands when the Agent side is available. All three conditions (dependencies × models × switch) must hold before the side panel shows 🎤.

| Parameter | Default | Description |
|-----------|---------|-------------|
| Voice input master switch | Off | Master gate; with it off, 🎤 stays hidden even when dependencies and models are ready |
| Recognition language | Auto | `auto` / Chinese / English / Japanese / Korean / Cantonese |
| Streaming model | Auto-select | Produces the live draft while you speak (the `online` pack) |
| Finalize model | Auto-select | Re-transcribes the whole clip after you stop (the `offline` pack; determines punctuation and number normalization quality) |
| Recognition pacing | Balanced | Instant / Balanced / Precise: Instant shows only the streaming draft, Balanced refines sentence by sentence while you speak, Precise emits text when a sentence ends; applies to the next recording |
| Input device | Follow system default | Any recording device on the machine can be picked; if the chosen device disappears, capture falls back to the system default and says so once on the recorder strip |
| Idle unload | 10 min | How long an idle engine lives before memory is released; `0` disables unloading |
| Dependency status | — | Shows the `sherpa-onnx-node` version and offers one-click install when missing |
| Microphone grant | — | "Grant" opens a tab to approve once (no prompt is possible from a side panel) |

Model packs live in `~/.ai-helper-agent/asr/models/<id>/` (one directory per pack, each containing `manifest.json`) and can be discovered by scan, imported from a folder, or downloaded from the built-in catalog.

### Chat Settings (in the side panel)

| Parameter | Default | Description |
|-----------|---------|-------------|
| Memory Limit | Unlimited | Dropdown next to the "Memory" toggle: Unlimited / last 200 / 100 / 50 / 20 / 10 / 5 / 2 / custom 1-400 messages |
| Context Window | Auto | Inferred from model name (detects up to 256K by default); customizable when adding a model |

### Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+T` / `Cmd+T` | Open/close tool selection panel |
| `Alt+/` | Show shortcuts panel |
| `Alt+S` | Full-page screenshot |
| `Alt+Shift+S` | Region screenshot |
| `Alt+N` | New session |
| `Alt+W` / `Alt+Shift+W` | Switch session (Alt+Tab-like: hold Alt and press repeatedly to cycle, release to confirm; Shift reverses) |
| `Alt+Q` | Close current session |
| `Alt+E` | Edit the latest user message |
| `Alt+V` | Voice input: start / stop recording (also fires while focus is on the page) |
| Right `Alt` / right `Ctrl` | Voice input single-key trigger (optional, off by default; enable under Options → Voice → Quick trigger) |
| `Alt+↑/↓` | Jump between questions (previous / next) |
| `Alt+Ctrl/Cmd+↑/↓` | Jump to top / bottom |
| `Tab` (left handle) | Focus the handle and open the question list (keyboard reachable) |
| `↑` / `↓` / `Home` / `End` (in list) | Move focus between question items, `Enter` to jump |
| `Enter` / `Space` (handle) | Pin / unpin the question list |
| `Alt+T` | Toggle the todo panel |
| `Alt+A` | Focus the todo add box |
| `↑` / `↓` (inside the todo panel) | Move focus between todo rows (the shortcuts' target) |
| `Alt+B` / `Alt+L` | Add a note / a link to the focused todo |
| `Alt+D` / `Alt+P` | Mark done (press again to revert) / cycle priority |
| `Esc` | Close shortcuts panel / clear input / collapse question list (clears search text first) |
| `Ctrl+Shift+Y` / `Cmd+Shift+Y` | Global shortcut to open side panel |

---

## State Management Design

### Dual-Export Proxy Pattern

[state.js](./src/side_panel/state.js) uses a unique dual-export Proxy pattern:

```js
// Both imports point to the same data
import state from './state.js';      // state.messageHistory
import { messageHistory } from './state.js'; // Direct destructuring
```

Proxy getter/setter delegates to top-level `let` bindings, ensuring all modules share the same state without a framework. Supports 80+ state fields including image input, file attachments, skill selection, MCP service selection, etc.

### Data Persistence Strategy

| Data Type | Storage | Description |
|-----------|---------|-------------|
| Extension Config | `chrome.storage.local` | API Key, ReAct params, models, image recognition, UI theme (`appTheme`), etc. |
| Chat Sessions | IndexedDB (`ai-helper-db`) | Active sessions + archived sessions |
| Sidebar Todos | IndexedDB (`todos`) | Title/status/note/due date/order/priority/link/previous status |
| Session Goals | `chrome.storage.local.sessionGoals` + the checkpoint scene | Goal text/progress/budget/approval state; the checkpoint is authoritative for resume, the mirror hydrates cold starts (last 50 sessions) |
| UI Prototypes | IndexedDB | Associated by session |
| Toolbar Config | `chrome.storage.local` | Tool list, ordering, domain blocklist |
| Input History | `chrome.storage.local` | Auto-dedup management |
| Cross-Restart Messages | `chrome.storage.session` | SW restart recovery, background task persistence |
| Memory Vector Config | `memoryEmbedding` inside the agent `config.json` | Written by the Memory tab; not stored in the extension |
| Memories and Derived Vectors | agent `memory/` directory (`global-memory.json` / `memory-vectors.json`) | Memories are the single source of truth; the vector file can be dropped and rebuilt |

### IndexedDB Database Design

`ai-helper-db` (v7), nine object stores:

| Store | Purpose |
|-------|---------|
| `sessions` | Active sessions (index: updatedAt) |
| `activeSession` | Current active session ID |
| `archivedSessions` | Archived sessions (index: createdAt) |
| `uiPrototypes` | UI prototypes (index: createdAt, sessionId) |
| `tokenStats` | Token usage stats (index: timestamp, sessionId) |
| `reactCheckpoints` | ReAct Checkpoints (7-day TTL auto-expiry) |
| `bookmarks` | Message bookmarks (index: sessionId, pinned, createdAt) |
| `scheduledTasks` | Scheduled tasks (index: nextRunAt, enabled) |
| `todos` | Sidebar todos (index: status, createdAt) |

Supports automatic transaction failure recovery and legacy `chrome.storage.local` auto-migration.

---

## FAQ

**Q: Extension icon not showing after loading?**
Ensure Developer mode is enabled on `chrome://extensions/` and the correct extension directory is selected.

**Q: Side panel won't open?**
Chrome version must be ≥ 114. Older versions don't support the Side Panel API.

**Q: Tool invocation doesn't work?**
Check if tools are enabled on the options page. Some tools require specific website permissions. Agent tools require prior pairing.

**Q: Build filenames have hashes?**
`scripts/fix-build.js` automatically renames hashed filenames to stable names — no reload needed.

**Q: How to enable image recognition?**
In the Options page "Basic" tab, turn on "Enable Image Recognition". Optionally configure an independent Vision API Base/Key/Model.

**Q: How to upload files for Q&A?**
Paste or drag files into the input area, supporting PDF/Word/Excel/Text. With Agent connected, files are uploaded to the working directory for deeper manipulation.

**Q: How to connect the local Agent?**
```bash
# Global install (recommended)
npm install -g ai-helper-agent && ai-helper-agent start
# Or start locally
cd agent && npm install && npm start
```
Then enter the 6-digit pairing code shown in the terminal on the extension options page "Agent" tab.

**Q: How to add MCP tools?**
Options → "Toolbox" tab → Add MCP Server → Fill in command and args → Connect. Tools auto-register into the system.

**Q: How to import/export conversations?**
Click the "Export" button below the sidebar input box to select multiple sessions for batch export. Import via file picker.

**Q: Agent command execution fails?**
Ensure the agent service is running (`npm start`), and check that `~/.ai-helper-agent/config.json` `allowedPaths` includes the target path.

**Q: How to run Agent in the background?**
Use `ai-helper-agent start -b` or `aha start -b` background startup mode. Use `ai-helper-agent stop` to stop, `ai-helper-agent status` to check status.

**Q: Are Agent operations logged?**
Yes. All file reads/writes, command executions, and security events are recorded in audit logs located at `~/.ai-helper-agent/logs/`, in JSON Lines format, rotated daily and capped at 30 files (anything over 10MB is cleaned up automatically). Queryable via `/api/logs/query` (`limit` / `category` / `offset`, covering the last 7 days by default).
