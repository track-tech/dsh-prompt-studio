/**
 * Logic tests for dsh-prompt-studio. Runs on plain Node (built-ins only):
 *
 *   node test/simulate.mjs
 *
 * It fakes the three services the plugin looks up by name, so it verifies
 * deferred registration, section text, file resolution, seeding, truncation,
 * and the prompt_file tool — not real DSH prompt assembly or the tool pipeline.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

function fakeContext(cwd, { eager = true } = {}) {
  const sections = new Map()
  const tools = new Map()
  const listeners = new Map()
  const registrar = { calls: 0 }
  const services = {
    systemPrompt: {
      getSectionOrder: () => 0,
      section(definition) {
        sections.set(definition.name, definition)
        return () => sections.delete(definition.name)
      },
    },
    workingDirectory: { get: () => cwd },
    tools: {
      register(definition) {
        registrar.calls += 1
        tools.set(definition.name, definition)
        // A real root registry emits `tools/change` synchronously here.
        listeners.get('tools/change')?.()
        return () => tools.delete(definition.name)
      },
    },
  }
  const provided = {}
  if (eager) Object.assign(provided, services)
  return {
    ctx: {
      get(name) {
        return provided[name]
      },
      on(event, listener) {
        listeners.set(event, listener)
        return () => listeners.delete(event)
      },
      effect(setup) {
        const dispose = setup()
        return () => dispose?.()
      },
    },
    provide(...names) {
      for (const name of names) provided[name] = services[name]
    },
    emit(event) {
      listeners.get(event)?.()
    },
    sections,
    tools,
    registrar,
  }
}

function sessionAt(cwd) {
  return { header: { cwd } }
}

async function main() {
  const root = mkdtempSync(join(tmpdir(), 'prompt-studio-'))
  try {
    const workspace = join(root, 'workspace')
    const process1 = fakeContext(workspace)
    // The fake cwd is returned for any session; create the directory first.
    mkdirSync(workspace, { recursive: true })
    apply(process1.ctx, { fileName: 'SYSTEM_PROMPT.md', fallbackPath: join(root, 'global.md'), maxBytes: 4096 })
    const section = process1.sections.get('deployment:persona-prefix')
    const mechanics = process1.sections.get('prompt-studio:file')
    const tool = process1.tools.get('prompt_file')
    assert.ok(section, 'persona prefix section registered')
    assert.ok(mechanics, 'mechanics section registered')
    assert.ok(tool, 'prompt_file tool registered')
    assert.equal(process1.registrar.calls, 1, 'synchronous tools/change does not double-register')
    assert.equal(section.interpolate, false)
    assert.equal(section.complete, false)
    assert.match(mechanics.text({ session: sessionAt(workspace) }), /SYSTEM_PROMPT\.md/)

    const seeded = section.text({ session: sessionAt(workspace) })
    const file = join(workspace, 'SYSTEM_PROMPT.md')
    assert.ok(existsSync(file), 'starter file seeded')
    assert.match(seeded, /Prompt Studio|提示词/)
    assert.match(seeded, /系统提示词/)

    writeFileSync(file, '# edited\n\nnew rules\n', 'utf8')
    assert.match(section.text({ session: sessionAt(workspace) }), /new rules/)

    const shown = await tool.execute({ action: 'show' }, { agent: { session: sessionAt(workspace) }, signal: new AbortController().signal })
    assert.equal(shown.path, file)
    assert.equal(shown.exists, true)
    assert.match(shown.content, /new rules/)
    assert.match(tool.output.render(undefined, shown)[0].text, /new rules/)

    const written = await tool.execute(
      { action: 'write', content: 'You are terse.' },
      { agent: { session: sessionAt(workspace) }, signal: new AbortController().signal },
    )
    assert.equal(written.path, file)
    assert.equal(readFileSync(file, 'utf8'), 'You are terse.\n')
    // DSH trims sections at assembly; the callback itself returns the file text.
    assert.equal(section.text({ session: sessionAt(workspace) }).trim(), 'You are terse.')
    assert.match(tool.output.render(undefined, written)[0].text, /已写入/)

    const reset = await tool.execute({ action: 'reset' }, { agent: { session: sessionAt(workspace) }, signal: new AbortController().signal })
    assert.match(readFileSync(file, 'utf8'), /系统提示词/)
    assert.match(tool.output.render(undefined, reset)[0].text, /已写入/)

    // Fallback path applies when the workspace has no file.
    const workspace2 = join(root, 'workspace-2')
    mkdirSync(workspace2, { recursive: true })
    const globalFile = join(root, 'global.md')
    writeFileSync(globalFile, 'global prompt\n', 'utf8')
    const process2 = fakeContext(workspace2)
    apply(process2.ctx, { fileName: 'SYSTEM_PROMPT.md', fallbackPath: globalFile })
    const section2 = process2.sections.get('deployment:persona-prefix')
    assert.equal(section2.text({ session: sessionAt(workspace2) }).trim(), 'global prompt')
    assert.ok(!existsSync(join(workspace2, 'SYSTEM_PROMPT.md')), 'fallback does not seed the workspace')

    // No session: starter text, nothing written.
    const workspace3 = join(root, 'workspace-3')
    const process3 = fakeContext(workspace3)
    apply(process3.ctx, { fileName: 'SYSTEM_PROMPT.md', fallbackPath: join(root, 'absent.md') })
    const preview = process3.sections.get('deployment:persona-prefix').text({})
    assert.match(preview, /提示词/)
    assert.ok(!existsSync(join(workspace3, 'SYSTEM_PROMPT.md')), 'preview never creates files')

    // Truncation.
    const workspace4 = join(root, 'workspace-4')
    mkdirSync(workspace4, { recursive: true })
    writeFileSync(join(workspace4, 'SYSTEM_PROMPT.md'), 'x'.repeat(5000), 'utf8')
    const process4 = fakeContext(workspace4)
    apply(process4.ctx, { fileName: 'SYSTEM_PROMPT.md', fallbackPath: join(root, 'absent2.md'), maxBytes: 2048 })
    assert.match(process4.sections.get('deployment:persona-prefix').text({ session: sessionAt(workspace4) }), /已截断/)

    // Complete mode: sole section, no mechanics note.
    const process5 = fakeContext(workspace4)
    apply(process5.ctx, { fileName: 'SYSTEM_PROMPT.md', fallbackPath: join(root, 'absent3.md'), mode: 'complete' })
    assert.equal(process5.sections.get('deployment:persona-prefix').complete, true)
    assert.equal(process5.sections.has('prompt-studio:file'), false)

    // Services arriving after activation: nothing throws, then registration completes.
    const workspace6 = join(root, 'workspace-6')
    mkdirSync(workspace6, { recursive: true })
    const process6 = fakeContext(workspace6, { eager: false })
    apply(process6.ctx, { fileName: 'SYSTEM_PROMPT.md', fallbackPath: join(root, 'absent4.md') })
    assert.equal(process6.sections.size, 0, 'no registration before services exist')
    assert.equal(process6.tools.size, 0, 'no tool before services exist')
    process6.provide('systemPrompt', 'workingDirectory', 'tools')
    await new Promise(resolve => setTimeout(resolve, 120))
    assert.ok(process6.sections.get('deployment:persona-prefix'), 'section registers after services arrive')
    assert.ok(process6.tools.get('prompt_file'), 'tool registers after services arrive')

    // A tool registry that refuses registration is retried, not fatal.
    const workspace7 = join(root, 'workspace-7')
    mkdirSync(workspace7, { recursive: true })
    const process7 = fakeContext(workspace7)
    let refusals = 1
    const register = process7.ctx.get('tools').register
    process7.ctx.get('tools').register = (definition) => {
      if (refusals > 0) {
        refusals -= 1
        throw new TypeError('tool root is not ready')
      }
      return register(definition)
    }
    apply(process7.ctx, { fileName: 'SYSTEM_PROMPT.md', fallbackPath: join(root, 'absent5.md') })
    assert.equal(process7.tools.size, 0, 'first registration refused')
    await new Promise(resolve => setTimeout(resolve, 160))
    assert.ok(process7.tools.get('prompt_file'), 'registration retried until it succeeds')

    console.log('prompt-studio: all logic checks passed')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
