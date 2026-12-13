# Prompt Studio

Prompt Studio is the Standard composition with its leading system prompt moved into a file you can edit at any time.

## What it does

- Keeps every Standard tool: shells, files, search, jobs, delegation, plan mode, compaction, web, skills, goals, and documents.
- Replaces the fixed persona prefix with `SYSTEM_PROMPT.md` from the session's working directory, falling back to `$DSH_HOME/prompts/prompt-studio.md` (default `~/.dsh`).
- Re-reads that file before every model request. Saving a change affects the next request; no reinstall and no new session.
- Seeds the starter prompt on first use when no file exists, so there is always something to edit.
- Adds a `prompt_file` tool so the agent can show, replace, or reset the same file the mode reads.
- Adds one small always-on note naming the active file, so the agent can find it even after you replace the prompt text.

## What stays fixed

Tool schemas and their guidance, file-link rules, runtime context (time, working directory, sandbox policy), `AGENTS.md`/`CLAUDE.md` loading, skills, and plan mode are owned by the surrounding composition. The editable file supplies the leading instructions only.

## Use it

1. Start a new session and pick **Prompt Studio**.
2. Edit `SYSTEM_PROMPT.md` in the sidebar, or tell the agent what to change.
3. Keep talking; each request reads the file again.

## Limits

- Plain literal text: `{{...}}` is not interpolated.
- The file is capped at `maxBytes` (32 KiB in the shipped mode); excess text is truncated with a notice.
- Editing a live prompt appends a superseding instruction to conversation history; earlier text stays until compaction.
- Existing sessions do not switch mode; the mode is fixed when the session starts.
- `mode: complete` (one line in the bundle patch) instead makes the file the entire system prompt, suppressing identity, tool guidance, and the active-file note.
