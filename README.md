# Qwen Diff Reminder

[![npm version](https://img.shields.io/npm/v/qwen-diff-reminder)](https://www.npmjs.com/package/qwen-diff-reminder)
[![License: MIT](https://img.shields.io/npm/l/qwen-diff-reminder)](https://github.com/zhek/qwen-diff-reminder/blob/main/LICENSE)

**Related diff-reminder plugins:** [OpenCode](https://github.com/zhek/opencode-diff-reminder) · [Antigravity](https://github.com/zhek/antigravity-diff-reminder) · [Codex](https://github.com/zhek/codex-diff-reminder)

**Claude Code-style file change reminders for Qwen Code:** detects manual edits (including external paths) and injects line-numbered diffs into context, so you never have to tell the agent to re-read modified files.

## Why use it

- **No manual re-read prompts:** Edit files in your editor between prompts—the agent automatically receives the updated lines on your next message.
- **Overwrite protection:** Blocks `write_file` and `edit` if a file changed on disk since the agent last read it.
- **Works anywhere:** Tracks files inside and outside `cwd` (including `~` paths) without requiring `.git`.
- **Context-friendly:** Injects only compact `cat -n` line snippets within strict size budgets.

## Example

```text
  Without this extension                        With Qwen Diff Reminder
 ────────────────────────                      ─────────────────────────
  1. You: "Check @data.json"                    1. You: "Check @data.json"
  2. You edit data.json & save                  2. You edit data.json & save
  3. You: "What's the status?"                  3. You: "What's the status?"
  4. Qwen: ❌ Answers from old file               ↳ Extension attaches only changed lines
     (until you say "re-read data.json")        4. Qwen: ✅ Answers using updated data
```

On step 3, the extension silently attaches this reminder to your prompt:

```xml
<system-reminder>
Note: /path/to/data.json changed on disk since you last read it. That's usually deliberate, so take it as the current state rather than reverting it; if the change looks wrong, say so rather than undoing it yourself — otherwise no need to call it out. Here are the relevant changes (shown with line numbers):
12	  "status": "approved"
</system-reminder>
```

## What it does

The extension uses four Qwen Code command hooks:

- `PreToolUse` for `write_file|edit` — blocks the write when a tracked file was modified since the agent last read it. The exact message is:
  `File has been modified since read, either by the user or by a linter. Read it again before attempting to write it.`
- `PostToolUse` for `read_file|write_file|edit` — stores a normalized snapshot (CRLF converted to LF) of the file in the session state.
- `UserPromptSubmit` — compares tracked files with their snapshots and injects a `<system-reminder>` block with line-numbered changes. Files referenced in the prompt as `@path` (for example `@data.txt`, `@../notes.txt`, or `@~/my_data.txt`) are tracked automatically even when no file tool is called; relative paths resolve against the project `cwd`, and spaces or punctuation in the path can be escaped with `\` (for example `@my\ notes.txt`). Mentioning a changed file as `@path` does not produce a reminder for that same prompt because Qwen Code already includes the file's current content.
- `SessionEnd` — removes the session state file.

Files inside and outside the project `cwd` are supported, including `~` paths, and the extension works without `.git`.

## Install

Install from npm:

```bash
qwen extensions install qwen-diff-reminder
```

Install from GitHub:

```bash
qwen extensions install zhek/qwen-diff-reminder
```

Install from a local checkout:

```bash
qwen extensions install ./qwen-diff-reminder
```

For development, link the checkout instead:

```bash
qwen extensions link ./qwen-diff-reminder
```

Restart Qwen Code after changing extension code or activation.

## Requirements

- Qwen Code with hooks enabled (hooks are enabled by default).
- `node` available on `PATH` for running the hook script.

## Behaviour and limits

- Session state is stored at `os.tmpdir()/qwen-diff-reminder-<session_id>.json` and removed on `SessionEnd`.
- Up to `100` files are tracked per session; the least recently accessed file is evicted first (LRU).
- URLs and a lone `@` in a prompt are ignored when looking for `@path` mentions.
- Files larger than `1 MB` (`1048576` bytes) are not cached. If a tracked file grows past that size before a prompt, its cache entry is removed and the reminder reports:
  `Note: <path> changed on disk and is larger than 1 MB. Read it again via read_file before relying on its contents.`
- A tracked file deleted before a prompt removes its cache entry and adds:
  `Note: <path> was deleted on disk since you last read it.`
- Changed-line fragments include `3` lines of context and use `cat -n` style (`<line-number>\t<line-text>`).
- A single-file diff is limited to `200` lines and `8 KB` (`8192` bytes). Exceeding either limit replaces the diff with:
  `Note: <path> changed on disk significantly (+N/-M lines). Read it again via read_file before relying on its contents.`
- One prompt carries at most `15` files with detailed diffs and `20 KB` (`20480` bytes) of reminder content. Remaining changed files are listed as `<path> (changed on disk, diff omitted due to context budget)`.
- The detailed reminder text is:
  `Note: <path> changed on disk since you last read it. That's usually deliberate, so take it as the current state rather than reverting it; if the change looks wrong, say so rather than undoing it yourself — otherwise no need to call it out. Here are the relevant changes (shown with line numbers):`

## License

[MIT](https://github.com/zhek/qwen-diff-reminder/blob/main/LICENSE)
