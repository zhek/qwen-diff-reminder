# AGENTS.md

`qwen-diff-reminder` — a Qwen Code extension (dependency-free Node.js ESM, Node `>=22`, tests run with Node's built-in runner and Bun, distributed via npm).

The extension is implemented as a native Qwen Code extension (`qwen-extension.json`, `hooks/hooks.json`, `scripts/watcher.mjs`) with tests in `test/watcher.test.mjs`. There are no runtime dependencies, no build step, and no TypeScript toolchain; follow the actual scripts in `package.json` rather than adding a compiler just for typechecking.

Identity is fixed: package, repository, and extension name `qwen-diff-reminder`. Do not rename it to variants such as `qwen-code-diff-reminder`. Qwen Code extension names use lowercase letters, digits, and dashes, and are expected to match the extension directory name.

## Non-negotiable rules

- **All code must be covered by automated tests.** New functionality and bug fixes always get one — a bug-fix test must reproduce the original defect (fails before the fix, passes after). An implementation task without tests is not done.
- **Definition of done.** `node --test` (the `package.json` `test` script) and `bun test` pass, new behaviour has a test, and a user-visible change updates `README.md` and `CHANGELOG.md` in the same commit. Documentation is part of the task, not a follow-up. A change with nothing for the user to notice — `chore`, `docs`, `refactor`, test work — does not touch `CHANGELOG.md`.
- **Everything is English.** Code, identifiers, file names, `README.md`, `CHANGELOG.md`. There is no `README.ru.md` and no `docs/` tree; `README.md` is the only user-facing document.
- **README links are absolute.** `README.md` may be published on npm and rendered outside this tree, so every Markdown link and image in it MUST be a full `https://…` URL, including the license. A relative `LICENSE` link is broken there.
- **Changelog first, versions later.** An ordinary PR never touches the version. A user-visible change is added to `CHANGELOG.md` under `## Unreleased` at the top of the file, under the same subheadings a released entry uses: `### Added`, `### Changed`, `### Fixed`, `### Removed`. Such a PR creates no `## [X.Y.Z]` heading, adds no release link, and leaves every version field alone. The `## Unreleased` section is created by the first PR with something to put in it.
- **Only a PR from `chore/release-<version>` moves a version**, and it moves every trace of it in one commit: `## Unreleased` becomes `## [X.Y.Z] — date` with that day's date, `[X.Y.Z]: https://github.com/zhek/qwen-diff-reminder/releases/tag/vX.Y.Z` is appended, and the version in `package.json` and `qwen-extension.json` becomes `X.Y.Z`. A feature raises the minor, a fix the patch. The commit is `chore: release <version>`. There is no `release` commit type in this project: squash-merge turns the PR title into the commit on `main`, so a type from the convention beats a prettier word. Anything a release PR leaves behind in `Unreleased` silently ships with the next release, which is the cost of a partial release PR.
- **Write `CHANGELOG.md` and `README.md` from the user's side.** What changed in behaviour, what became configurable, what stopped working. Implementation detail — function and module names, how hooks dispatch, internal protocol fields — does not belong in a document a user reads; put it in code comments or the PR description. The test: if a line cannot be checked without opening the source, it is not a description for the user.
- **README pins every user-visible value.** A change that introduces or alters an option, user-visible text (message, reminder, error text), a default value or a constant must state it verbatim in `README.md`: the exact option name, its default value (say so when there is none), the text itself rather than a summary, and the constant's exact value and unit. "A configurable message" or "an error message" is not enough — a reader must be able to check the value without opening the source.
- **No logging to stdout.** Qwen Code command hooks read one JSON event on stdin and parse JSON from stdout; a stdio MCP server uses stdout as its protocol stream. Never write diagnostics there. Use stderr for temporary debugging during development and remove it before merge.

## Commands

There are no dependencies to install; if one is ever added, use `npm install`. Follow `package.json` if scripts differ and update this file.

```bash
node --test                         # full suite (same as npm test)
bun test                            # same suite under Bun
node --test test/watcher.test.mjs   # single file
```

Both test runners must pass; `npm test` runs `node --test`.

Local Qwen Code testing:

```bash
qwen extensions link .        # symlink this checkout into Qwen Code
qwen extensions update <name> # needed only for an installed copy
```

`qwen extensions link .` makes edits visible without reinstalling. Restart Qwen Code after changing plugin/Mod code, manifest, options, or activation; hook definitions reload only when `/hooks` is reopened. `/extensions` hot-reloads extension management, not your plugin entrypoint.

Before a release, verify the packed tarball, not only the sources: `npm pack`, extract it into a temporary directory, install that directory with `qwen extensions install <dir>`, start `qwen`, and confirm the extension loads and its entrypoint works. `node --test` / `bun test` load sources from the repo and do not catch runtime files omitted from the npm package by `files` or `.npmignore`.

## Plugin structure that matters

- **This project uses the native Qwen Code extension format** with root `qwen-extension.json` (`name` `qwen-diff-reminder`), `hooks/hooks.json`, and `scripts/watcher.mjs`. Do not add a second root manifest (`plugin.json`) or switch to portable Agent Plugins v1 or Mods: Agent Plugins v1 ignores commands, agents, workflows, context, settings and channels, while Mods are disabled by default behind `experimental.mods` and support only a subset of the Claude Mod API.
- **The native Qwen extension manifest** is `qwen-extension.json`; its `name` is expected to match the extension directory name and its version must stay in sync with `package.json`. The extension package must include the root manifest and every referenced runtime file — npm's `files` field and `.npmignore` can silently drop them.
- **Qwen Code command hooks** exchange JSON on stdout: stdin carries one event, exit 0 with empty stdout means "no opinion", and invalid output, timeouts or nonzero exit codes contribute no decision. Keep the protocol stream clean. `QWEN_PROJECT_DIR`, `CLAUDE_PROJECT_DIR` and `GEMINI_PROJECT_DIR` are available in hook environments; quote them in shell commands.
- **Qwen Code is a Gemini CLI fork that has diverged.** Do not copy Gemini CLI, Claude Code, or OpenCode plugin docs/APIs without checking Qwen Code support. Some compatibility is partial — for example, portable Agent Plugins v1 keeps only skills and MCP (plus working-draft hooks), not commands or agents.

## Git conventions

Commit messages are **English**, Conventional Commits.

Types: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `chore`. Dependency bumps, build/config changes, and formatting land under `chore`.

```text
<type>: <description>
```

- **No scope.** The description is enough; a scope repeats the area and filters nothing.
- Keep the body short. The code says *what*; the commit says *why*. Long bodies go stale faster than short ones.

Rules:

- **`main` is always green** — all tests pass under `node --test` and `bun test`.
- **One branch per unit of work**, branched from `main`: `feat/<slug>`, `fix/<slug>`, `chore/<slug>`.
- **`feat:` and `fix:` carry their tests in the same commit** — the test ships with the code, not in a follow-up.
- **Rule changes are `docs:` commits.** Editing `AGENTS.md` goes in a `docs:` commit, separate from implementation commits.
- **Documentation follows the change.** When a change is user-visible, `README.md` and `CHANGELOG.md` are updated in the same commit as the behaviour they describe; a docs-only edit may touch either alone.
- **Squash-merge** the PR into `main`; the PR title becomes the commit message.

## Docs

- Official Qwen Code extension docs: `https://qwenlm.github.io/qwen-code-docs/en/users/extension/introduction/`. The writable source is `docs/users/extension/` in `https://github.com/QwenLM/qwen-code`.
- Relevant pages: `getting-started-extensions`, `extension-releasing`, `agent-plugins`, `mods` under `/users/extension/`, and `/users/features/hooks/` for hook events and JSON contracts.
- When filling out `README.md`, start with `# Qwen Diff Reminder` — no emoji — followed by one sentence: what the extension adds and where. It is the only user-facing document.
- `README.md` is published on npm, so every link and image is a full `https://…` URL, including the license.
