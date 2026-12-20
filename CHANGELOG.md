# Changelog

## [1.0.0] — 2026-12-20

### Added

- Qwen Code extension with `PreToolUse`, `PostToolUse`, `UserPromptSubmit` and
  `SessionEnd` hooks that watches files read or edited by the agent, prevents
  overwriting externally modified files, and injects line-numbered change
  reminders into the next prompt with size, cache and context budgets.
- Files referenced in a user prompt with `@path` (for example `@fact.txt`) are
  tracked automatically even when Qwen Code inlines them without a file tool
  call, so later external edits trigger the reminder.

[1.0.0]: https://github.com/zhek/qwen-diff-reminder/releases/tag/v1.0.0
