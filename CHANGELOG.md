# Changelog

## Unreleased

### Added

- Qwen Code extension with `PreToolUse`, `PostToolUse`, `UserPromptSubmit` and
  `SessionEnd` hooks that watches files read or edited by the agent, prevents
  overwriting externally modified files, and injects line-numbered change
  reminders into the next prompt with size, cache and context budgets.
- Files referenced in a user prompt with `@path` (for example `@fact.txt`) are
  tracked automatically even when Qwen Code inlines them without a file tool
  call, so later external edits trigger the reminder.
