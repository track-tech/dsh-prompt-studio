/**
 * Prompt Studio — the leading system prompt of one agent preset, read live
 * from a user-editable file.
 *
 * The section named `deployment:persona-prefix` is dereferenced on every prompt
 * assembly, so a file saved between two model requests takes effect from the
 * next request without reinstalling anything. `mode: 'complete'` raises the
 * same text to the whole system prompt; the default `'persona'` keeps the
 * harness identity, tool guidance, and runtime context around it.
 *
 * The plugin declares no Cordis `inject` on purpose: a preset subtree is
 * mounted while Host services may still be starting, and a row that waits on
 * them is reported as a broken preset until they appear. Instead, this plugin
 * activates immediately and registers its prompt section and tool as soon as
 * both services exist, retrying on `tools/change` and a short timer. Every
 * attempt is recorded in `$DSH_HOME/prompt-studio.log` (default `~/.dsh`) so a failed registration
 * stays observable without breaking the preset card.
 *
 * Reads and writes use the host filesystem directly because the prompt file is
 * mode configuration rather than workspace content the agent manipulates
 * through ctx.fs. The plugin therefore touches exactly one resolved path.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'prompt-studio'

const PERSONA_SECTION = 'deployment:persona-prefix'
const MECHANICS_SECTION = 'prompt-studio:file'
const DEFAULT_FILE_NAME = 'SYSTEM_PROMPT.md'
const DEFAULT_MAX_BYTES = 65536
const MIN_MAX_BYTES = 1024
const MAX_WRITE_BYTES = 1024 * 1024
const STARTER_URL = new URL('./templates/SYSTEM_PROMPT.md', import.meta.url)
const MAX_LOG_BYTES = 128 * 1024

/** Used only when the packaged starter template cannot be read. */
const FALLBACK_STARTER = [
  '你是一个由用户亲手配置系统提示词的编码代理。',
  '',
  '用户要求修改你的系统提示词时，直接编辑本工作区的 SYSTEM_PROMPT.md；保存后下一轮请求生效。',
  '除了这份文件，你仍然拥有该模式的全部工具与 DeepSeek Harness 自带的行为规范。',
].join('\n')

let starter

/** DSH home, honoring DSH_HOME on every platform (Windows and POSIX). */
function dshHome() {
  const configured = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== ''
    ? process.env.DSH_HOME.trim()
    : undefined
  const home = configured ?? join(homedir(), '.dsh')
  return isAbsolute(home) ? home : resolve(process.cwd(), home)
}

const DEBUG_LOG = join(dshHome(), 'prompt-studio.log')

/** Best-effort activation record; never affects prompt behavior. */
function debugLog(message) {
  try {
    if (existsSync(DEBUG_LOG) && statSync(DEBUG_LOG).size > MAX_LOG_BYTES) writeFileSync(DEBUG_LOG, '')
    mkdirSync(dirname(DEBUG_LOG), { recursive: true })
    appendFileSync(DEBUG_LOG, `${new Date().toISOString()} ${message}\n`)
  } catch {
    // Logging is diagnostic only.
  }
}

/** The starter prompt shipped with the bundle, read once. */
function starterTemplate() {
  if (starter === undefined) {
    try {
      starter = readFileSync(fileURLToPath(STARTER_URL), 'utf8')
    } catch {
      starter = FALLBACK_STARTER
    }
  }
  return starter
}

/** Validate the preset row config, failing activation on a path escape. */
function settingsOf(raw) {
  const config = raw !== null && typeof raw === 'object' ? raw : {}
  const requested = typeof config.fileName === 'string' && config.fileName.trim() !== ''
    ? config.fileName.trim()
    : DEFAULT_FILE_NAME
  if (isAbsolute(requested)
    || requested.includes('\0')
    || requested.split(/[\\/]+/).includes('..')) {
    throw new TypeError(`prompt-studio: fileName must stay inside the working directory, got ${JSON.stringify(requested)}`)
  }
  const fallback = typeof config.fallbackPath === 'string' && config.fallbackPath.trim() !== ''
    ? expandHome(config.fallbackPath.trim())
    : join(dshHome(), 'prompts', 'prompt-studio.md')
  const maxBytes = Number.isSafeInteger(config.maxBytes) && config.maxBytes >= MIN_MAX_BYTES
    ? config.maxBytes
    : DEFAULT_MAX_BYTES
  return {
    fileName: requested,
    fallbackPath: isAbsolute(fallback) ? fallback : resolve(process.cwd(), fallback),
    maxBytes,
    mode: config.mode === 'complete' ? 'complete' : 'persona',
    seed: config.seed !== false,
    mechanics: config.mechanics !== false,
  }
}

function expandHome(value) {
  if (value === '~') return homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(homedir(), value.slice(2))
  return value
}

/** Read one service without throwing while the Host is still starting. */
function serviceOf(ctx, name) {
  try {
    return typeof ctx.get === 'function' ? ctx.get(name) : undefined
  } catch {
    return undefined
  }
}

/** The session's current directory, from the projection or the durable header. */
function workspaceCwd(ctx, session) {
  if (session === null || typeof session !== 'object') return undefined
  const workingDirectory = serviceOf(ctx, 'workingDirectory')
  if (workingDirectory !== undefined) {
    try {
      const cwd = workingDirectory.get(session)
      if (typeof cwd === 'string' && cwd !== '') return cwd
    } catch {
      // A session whose projection is not readable yet still carries its header cwd.
    }
  }
  const header = session.header
  const cwd = header !== null && typeof header === 'object' ? header.cwd : undefined
  return typeof cwd === 'string' && cwd !== '' ? cwd : undefined
}

/** The file that supplies the prompt now, preferring the workspace copy. */
function targetOf(ctx, settings, session) {
  const cwd = workspaceCwd(ctx, session)
  const workspace = cwd === undefined ? undefined : join(cwd, settings.fileName)
  if (workspace !== undefined && existsSync(workspace)) {
    return { path: workspace, kind: 'workspace' }
  }
  if (existsSync(settings.fallbackPath)) {
    return { path: settings.fallbackPath, kind: 'fallback' }
  }
  return workspace === undefined
    ? { path: settings.fallbackPath, kind: 'fallback' }
    : { path: workspace, kind: 'workspace' }
}

/** The file a write should replace: the active one, else the workspace slot. */
function writableTarget(ctx, settings, session) {
  const cwd = workspaceCwd(ctx, session)
  const workspace = cwd === undefined ? undefined : join(cwd, settings.fileName)
  if (workspace !== undefined && existsSync(workspace)) return workspace
  if (existsSync(settings.fallbackPath)) return settings.fallbackPath
  return workspace === undefined ? settings.fallbackPath : workspace
}

function codeOf(error) {
  return error !== null && typeof error === 'object' && typeof error.code === 'string'
    ? error.code
    : undefined
}

function describe(error) {
  const code = codeOf(error)
  if (code !== undefined) return code
  return error instanceof Error ? error.message : String(error)
}

/** Decode UTF-8, strip a BOM, and bound the text without splitting a character. */
function bounded(buffer, maxBytes) {
  let text = buffer.toString('utf8')
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1)
  const bytes = Buffer.byteLength(text, 'utf8')
  if (bytes <= maxBytes) return text
  const cut = buffer.subarray(0, maxBytes).toString('utf8').replace(/\uFFFD+$/, '')
  return `${cut}\n\n[系统提示词已截断：原件 ${bytes} 字节，上限 ${maxBytes} 字节。]`
}

/** Create the starter file without clobbering one that appeared meanwhile. */
function seedFile(path, text) {
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${text.trimEnd()}\n`, { encoding: 'utf8', flag: 'wx' })
    return true
  } catch (error) {
    return codeOf(error) === 'EEXIST'
  }
}

/**
 * Resolve the prompt text for one assembly.
 *
 * Seeding only happens for a real Session whose working directory already
 * exists, so a registry-only presentation never creates files.
 */
function promptText(ctx, settings, session, options = {}) {
  const target = targetOf(ctx, settings, session)
  try {
    return { target, exists: true, text: bounded(readFileSync(target.path), settings.maxBytes) }
  } catch (error) {
    if (codeOf(error) === 'ENOENT') {
      const text = starterTemplate()
      const seed = options.seed === true
        && settings.seed
        && session !== undefined
        && target.kind === 'workspace'
        && existsSync(dirname(target.path))
      return { target, exists: seed ? seedFile(target.path, text) : false, text }
    }
    return {
      target,
      exists: false,
      text: `[Prompt Studio] 系统提示词文件无法读取：${target.path}（${describe(error)}）。修复或删除该文件即可恢复。`,
      error,
    }
  }
}

function promptSection(ctx, settings) {
  return (context) => {
    try {
      return promptText(ctx, settings, context?.session, { seed: true }).text
    } catch (error) {
      return `[Prompt Studio] 系统提示词加载失败：${describe(error)}。`
    }
  }
}

function mechanicsSection(ctx, settings) {
  return (context) => {
    try {
      const target = targetOf(ctx, settings, context?.session)
      return [
        `[Prompt Studio] 本会话的系统提示词来自可编辑文件：${target.path}。`,
        '每次模型请求前都会重新读取它；用户要求查看或修改系统提示词时，用 prompt_file 工具或普通文件工具编辑该文件，保存后下一轮请求生效。',
        '文件内容按字面注入：不做 {{变量}} 插值，也不会覆盖工具说明、文件引用规则与运行时上下文。',
      ].join('\n')
    } catch {
      return ''
    }
  }
}

/** Render one tool result for the model. */
function renderToolResult(value) {
  if (value.action === 'show') {
    const header = `path: ${value.path}\nexists: ${value.exists ? 'yes' : 'no'}\nbytes: ${value.bytes}`
    return value.content === undefined ? header : `${header}\n\n${value.content}`
  }
  return `已写入 ${value.path}（${value.bytes} 字节）。改动从下一轮模型请求开始生效。`
}

/**
 * The mode's own editing tool: one bounded read/replace/reset over the exact
 * file the prompt section reads, so chat-driven prompt work cannot pick the
 * wrong copy.
 */
function promptTool(ctx, settings) {
  return {
    name: 'prompt_file',
    description: 'Read, replace, or reset the editable system prompt of this Prompt Studio session. The active file is re-read before every model request, so a change applies from the next request. Use "show" when the user asks what the system prompt currently says, "write" when the user asks to change or rewrite the system prompt, and "reset" to restore the starter prompt.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          description: 'One of: show (read the active file), write (replace its whole content with `content`), reset (restore the starter prompt).',
        },
        content: {
          type: 'string',
          description: 'The complete new system prompt. Required by write and ignored otherwise.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['action', 'path', 'exists', 'bytes'],
        properties: {
          action: { type: 'string' },
          path: { type: 'string' },
          exists: { type: 'boolean' },
          bytes: { type: 'number' },
          content: { type: 'string' },
        },
      },
      render(_args, value) {
        return [{ type: 'text', text: renderToolResult(value) }]
      },
    },
    async execute(args, exec) {
      const action = args !== null && typeof args === 'object' ? args.action : undefined
      if (action !== 'show' && action !== 'write' && action !== 'reset') {
        throw new Error('prompt_file: action must be "show", "write", or "reset"')
      }
      exec?.signal?.throwIfAborted?.()
      const session = exec?.agent?.session
      if (action === 'show') {
        const loaded = promptText(ctx, settings, session, { seed: false })
        if (loaded.error !== undefined) {
          throw new Error(`prompt_file: cannot read ${loaded.target.path}: ${describe(loaded.error)}`)
        }
        let bytes = Buffer.byteLength(loaded.text, 'utf8')
        if (loaded.exists) {
          try {
            bytes = statSync(loaded.target.path).size
          } catch {
            // The file disappeared between the read and the stat; report the text size.
          }
        }
        return {
          action,
          path: loaded.target.path,
          exists: loaded.exists,
          bytes,
          content: loaded.text,
        }
      }
      const content = action === 'reset' ? starterTemplate() : args.content
      if (typeof content !== 'string' || content.trim() === '') {
        throw new Error('prompt_file: write requires a non-empty content string')
      }
      const text = content.endsWith('\n') ? content : `${content}\n`
      const bytes = Buffer.byteLength(text, 'utf8')
      if (bytes > MAX_WRITE_BYTES) {
        throw new Error(`prompt_file: content is ${bytes} bytes, above the ${MAX_WRITE_BYTES}-byte limit`)
      }
      const path = writableTarget(ctx, settings, session)
      try {
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, text, 'utf8')
      } catch (error) {
        throw new Error(`prompt_file: cannot write ${path}: ${describe(error)}`)
      }
      return { action, path, exists: true, bytes }
    },
  }
}

/** Register the prompt sections; returns their disposers. */
function registerSections(systemPrompt, ctx, settings) {
  const disposers = []
  const order = systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX')
  disposers.push(systemPrompt.section({
    name: PERSONA_SECTION,
    order,
    text: promptSection(ctx, settings),
    interpolate: false,
    complete: settings.mode === 'complete',
    replacement: 'The editable system prompt was updated.',
  }))
  if (settings.mode !== 'complete' && settings.mechanics) {
    disposers.push(systemPrompt.section({
      name: MECHANICS_SECTION,
      order: order + 1,
      text: mechanicsSection(ctx, settings),
      interpolate: false,
    }))
  }
  return disposers
}

/** Backoff after a service or root registry is not ready yet. */
const RETRY_DELAYS = [0, 50, 200, 1000, 3000, 5000]
const MAX_ATTEMPTS = 12

export function apply(ctx, rawConfig) {
  const settings = settingsOf(rawConfig)
  const disposers = []
  // `running` guards re-entrancy: registering a tool emits `tools/change`
  // synchronously, which must not start a second registration attempt while
  // the first one is still finishing.
  const state = { section: false, tool: false, disposed: false, attempts: 0, timer: undefined, running: false }

  debugLog(`apply mode=${settings.mode} file=${settings.fileName} services: ${['systemPrompt', 'workingDirectory', 'tools']
    .map(name => `${name}=${typeof serviceOf(ctx, name)}`).join(' ')}`)

  const cleanup = () => {
    state.disposed = true
    if (state.timer !== undefined) {
      clearTimeout(state.timer)
      state.timer = undefined
    }
    for (const dispose of disposers.splice(0)) {
      try {
        dispose()
      } catch {
        // Teardown is best effort.
      }
    }
  }
  ctx.effect(() => cleanup)

  const registerSection = () => {
    const systemPrompt = serviceOf(ctx, 'systemPrompt')
    if (systemPrompt === undefined) return false
    try {
      disposers.push(...registerSections(systemPrompt, ctx, settings))
      state.section = true
      debugLog('prompt sections registered')
      return true
    } catch (error) {
      debugLog(`prompt section registration failed: ${describe(error)}`)
      return false
    }
  }

  const registerTool = () => {
    const tools = serviceOf(ctx, 'tools')
    if (tools === undefined) return false
    try {
      disposers.push(tools.register(promptTool(ctx, settings)))
      state.tool = true
      debugLog('prompt_file tool registered')
      return true
    } catch (error) {
      debugLog(`prompt_file registration deferred: ${describe(error)}`)
      return false
    }
  }

  const schedule = (reason) => {
    if (state.disposed || state.timer !== undefined || state.attempts >= MAX_ATTEMPTS) return
    const delay = RETRY_DELAYS[Math.min(state.attempts, RETRY_DELAYS.length - 1)]
    state.timer = setTimeout(() => {
      state.timer = undefined
      attempt(`retry ${reason}`)
    }, delay)
    state.timer.unref?.()
  }

  const attempt = (reason) => {
    if (state.disposed || state.running) return
    state.running = true
    try {
      state.attempts += 1
      if (state.attempts <= 3) {
        debugLog(`registration attempt ${state.attempts} (${reason}) section=${state.section} tool=${state.tool}`)
      }
      if (!state.section) registerSection()
      if (!state.tool) registerTool()
      if (!state.section || !state.tool) schedule(reason)
    } finally {
      state.running = false
    }
  }

  // A root tool registry selected after this plugin activates emits this event.
  ctx.on('tools/change', () => {
    if (!state.tool) attempt('tools/change')
  })

  attempt('apply')
}
