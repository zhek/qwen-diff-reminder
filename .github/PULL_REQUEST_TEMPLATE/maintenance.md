## Summary

<!-- Why this maintenance work matters. State it if any user-visible behaviour changes. -->

## Checklist

- [ ] This does not add new functionality; a feature uses the feature template.
- [ ] `node --test` passes.
- [ ] `bun test` passes.
- [ ] A code change comes with automated tests; a refactor keeps the existing tests green and does not change behaviour.
- [ ] If the change is user-visible (for example `perf`), it is under `## Unreleased` in `CHANGELOG.md`; `chore`, `docs`, `refactor` and test work leave `CHANGELOG.md` untouched.
- [ ] Version fields in `package.json` and `qwen-extension.json` are untouched; only a release PR moves them.
- [ ] Documentation changes update `README.md` in English; there is no `README.ru.md` and no `docs/` tree.
- [ ] Changes to the project rules in `AGENTS.md` are a separate `docs:` commit.
- [ ] If entrypoints or the published package changed, the packed tarball is verified: `npm pack`, extract it into a temporary directory, run `qwen extensions install <extracted-dir>`, start `qwen`, and confirm the extension loads; `bun test` only loads repo sources and does not catch files missing from the package.
