## Summary

<!-- What went wrong and what should happen instead. -->

Fixes #<issue>

Branch: `fix/<slug>`

## Reproduction

<!-- Steps, input or environment that shows the defect. -->

## Checklist

- [ ] A regression test reproduces the defect: it fails before the fix and passes after.
- [ ] The test and the fix are in the same commit.
- [ ] `bun test` passes.
- [ ] `bunx tsc --noEmit` passes.
- [ ] If the fix is user-visible, it is under `### Fixed` in `## Unreleased` of `CHANGELOG.md`.
- [ ] Version fields in `package.json` and the extension manifest are unchanged; only a release PR moves them.
- [ ] `README.md` is updated in English; there is no `README.ru.md` and no `docs/` tree.
- [ ] If entrypoints or the published package changed, the packed tarball is verified: `npm pack`, extract it into a temporary directory, run `qwen extensions install <extracted-dir>`, start `qwen`, and confirm the extension loads and the fix works; `bun test` only loads repo sources and does not catch files missing from the package.
