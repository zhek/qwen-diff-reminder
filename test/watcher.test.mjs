import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseAtMentions } from '../scripts/watcher.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WATCHER = path.join(ROOT, 'scripts', 'watcher.mjs');
const NODE = process.env.QWEN_TEST_NODE || 'node';

const MODIFIED_MESSAGE =
  'File has been modified since read, either by the user or by a linter. Read it again before attempting to write it.';
const DETECTED_PREFIX = (filePath) =>
  `Note: ${filePath} changed on disk since you last read it. That's usually deliberate, so take it as the current state rather than reverting it; if the change looks wrong, say so rather than undoing it yourself — otherwise no need to call it out. Here are the relevant changes (shown with line numbers):`;
const SIGNIFICANT_MESSAGE = (filePath, added, removed) =>
  `Note: ${filePath} changed on disk significantly (+${added}/-${removed} lines). Read it again via read_file before relying on its contents.`;
const LARGE_MESSAGE = (filePath) =>
  `Note: ${filePath} changed on disk and is larger than 1 MB. Read it again via read_file before relying on its contents.`;
const DELETED_MESSAGE = (filePath) =>
  `Note: ${filePath} was deleted on disk since you last read it.`;
const OMITTED_SUFFIX = '(changed on disk, diff omitted due to context budget)';

async function makeWorkspace() {
  const dir = await fs.mkdtemp(
    path.join(os.tmpdir(), 'qwen-diff-reminder-test-'),
  );
  const tmp = path.join(dir, 'tmp');
  const cwd = path.join(dir, 'project');
  const home = path.join(dir, 'home');
  await fs.mkdir(tmp, { recursive: true });
  await fs.mkdir(cwd, { recursive: true });
  await fs.mkdir(home, { recursive: true });
  return {
    dir,
    tmp,
    cwd,
    home,
    cleanup: () => fs.rm(dir, { recursive: true, force: true }),
    env: { TMPDIR: tmp, TMP: tmp, TEMP: tmp, HOME: home },
    statePath: (sessionId = 'session-1') =>
      path.join(tmp, `qwen-diff-reminder-${sessionId}.json`),
  };
}

function runHook(event, input, env = {}) {
  const result = spawnSync(NODE, [WATCHER, '--event', event], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  assert.equal(
    result.status,
    0,
    `hook ${event} failed: ${result.stderr || result.stdout}`,
  );
  return JSON.parse(result.stdout.trim() || '{}');
}

async function writeWithMtime(filePath, content, mtimeMs) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, 'utf8');
  const date = new Date(mtimeMs);
  await fs.utimes(filePath, date, date);
}

function baseInput(sessionId, cwd, toolInput) {
  return {
    session_id: sessionId,
    cwd,
    hook_event_name: 'PostToolUse',
    tool_input: toolInput,
  };
}

test('manifest and hook configuration are wired to watcher events', async () => {
  const manifest = JSON.parse(
    await fs.readFile(path.join(ROOT, 'qwen-extension.json'), 'utf8'),
  );
  assert.equal(manifest.name, 'qwen-diff-reminder');
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);

  const hooks = JSON.parse(
    await fs.readFile(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8'),
  ).hooks;
  assert.deepEqual(Object.keys(hooks).sort(), [
    'PostToolUse',
    'PreToolUse',
    'SessionEnd',
    'UserPromptSubmit',
  ]);
  assert.equal(hooks.PreToolUse[0].matcher, 'write_file|edit');
  assert.equal(
    hooks.PostToolUse[0].matcher,
    'read_file|write_file|edit',
  );
  for (const [event, definitions] of Object.entries(hooks)) {
    for (const definition of definitions) {
      for (const hook of definition.hooks) {
        assert.equal(hook.type, 'command');
        assert.match(hook.command, /scripts\/watcher\.mjs/);
        assert.match(hook.command, new RegExp(`--event ${event}`));
      }
    }
  }
});

test('PostToolUse caches snapshots and PreToolUse detects external edits', async () => {
  const ws = await makeWorkspace();
  try {
    const file = path.join(ws.cwd, 'data.txt');
    await writeWithMtime(file, 'one\r\ntwo\r\n', 1700000000000);

    const post = runHook('PostToolUse', baseInput('s1', ws.cwd, { file_path: file }), ws.env);
    assert.deepEqual(post, {});

    const state = JSON.parse(await fs.readFile(ws.statePath('s1'), 'utf8'));
    assert.deepEqual(state.files[file].content, 'one\ntwo\n');
    assert.equal(state.files[file].mtimeMs, 1700000000000);

    const allowed = runHook('PreToolUse', baseInput('s1', ws.cwd, { path: 'data.txt' }), ws.env);
    assert.deepEqual(allowed, {});

    await writeWithMtime(file, 'one\nchanged\n', 1700000005000);
    const denied = runHook('PreToolUse', baseInput('s1', ws.cwd, { file_path: file }), ws.env);
    assert.deepEqual(denied, {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: MODIFIED_MESSAGE,
      },
    });

    runHook('PostToolUse', baseInput('s1', ws.cwd, { file_path: file }), ws.env);
    const reallowed = runHook('PreToolUse', baseInput('s1', ws.cwd, { file_path: file }), ws.env);
    assert.deepEqual(reallowed, {});
  } finally {
    await ws.cleanup();
  }
});

test('PreToolUse allows an untracked file or a deleted tracked file', async () => {
  const ws = await makeWorkspace();
  try {
    const file = path.join(ws.cwd, 'new.txt');
    assert.deepEqual(
      runHook('PreToolUse', baseInput('s2', ws.cwd, { file_path: file }), ws.env),
      {},
    );

    await writeWithMtime(file, 'a\n', 1700000000000);
    runHook('PostToolUse', baseInput('s2', ws.cwd, { file_path: file }), ws.env);
    await fs.unlink(file);

    assert.deepEqual(
      runHook('PreToolUse', baseInput('s2', ws.cwd, { file_path: file }), ws.env),
      {},
    );
    const state = JSON.parse(await fs.readFile(ws.statePath('s2'), 'utf8'));
    assert.equal(state.files[file], undefined);
  } finally {
    await ws.cleanup();
  }
});

test('UserPromptSubmit returns {} when there is no state or nothing changed', async () => {
  const ws = await makeWorkspace();
  try {
    const input = {
      session_id: 's3',
      cwd: ws.cwd,
      hook_event_name: 'UserPromptSubmit',
    };
    assert.deepEqual(runHook('UserPromptSubmit', input, ws.env), {});

    const file = path.join(ws.cwd, 'same.txt');
    await writeWithMtime(file, 'same\n', 1700000000000);
    runHook('PostToolUse', baseInput('s3', ws.cwd, { file_path: file }), ws.env);
    assert.deepEqual(runHook('UserPromptSubmit', input, ws.env), {});

    await writeWithMtime(file, 'same\n', 1700000005000);
    assert.deepEqual(runHook('UserPromptSubmit', input, ws.env), {});
    const state = JSON.parse(await fs.readFile(ws.statePath('s3'), 'utf8'));
    assert.equal(state.files[file].mtimeMs, 1700000005000);
  } finally {
    await ws.cleanup();
  }
});

test('UserPromptSubmit injects exact reminder with context lines and cat -n numbers', async () => {
  const ws = await makeWorkspace();
  try {
    const file = path.join(ws.cwd, 'notes.txt');
    const oldLines = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`);
    await writeWithMtime(file, `${oldLines.join('\n')}\n`, 1700000000000);
    runHook('PostToolUse', baseInput('s4', ws.cwd, { file_path: file }), ws.env);

    const newLines = [...oldLines];
    newLines[9] = 'line 10 changed';
    await writeWithMtime(file, `${newLines.join('\r\n')}\r\n`, 1700000005000);

    const result = runHook(
      'UserPromptSubmit',
      { session_id: 's4', cwd: ws.cwd },
      ws.env,
    );
    const context = result.hookSpecificOutput.additionalContext;
    assert.equal(result.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
    assert.match(context, /^<system-reminder>\n/);
    assert.match(context, /\n<\/system-reminder>$/);
    assert.ok(context.includes(DETECTED_PREFIX(file)));
    assert.ok(context.includes('7\tline 7'));
    assert.ok(context.includes('10\tline 10 changed'));
    assert.ok(context.includes('13\tline 13'));
    assert.ok(!context.includes('6\tline 6'));
    assert.ok(!context.includes('14\tline 14'));

    const state = JSON.parse(await fs.readFile(ws.statePath('s4'), 'utf8'));
    assert.equal(state.files[file].content, `${newLines.join('\n')}\n`);
    assert.equal(state.files[file].mtimeMs, 1700000005000);

    assert.deepEqual(
      runHook('UserPromptSubmit', { session_id: 's4', cwd: ws.cwd }, ws.env),
      {},
    );
  } finally {
    await ws.cleanup();
  }
});

test('deleted files produce a deletion notice and are removed from state', async () => {
  const ws = await makeWorkspace();
  try {
    const file = path.join(ws.cwd, 'gone.txt');
    await writeWithMtime(file, 'x\n', 1700000000000);
    runHook('PostToolUse', baseInput('s5', ws.cwd, { file_path: file }), ws.env);
    await fs.unlink(file);

    const result = runHook(
      'UserPromptSubmit',
      { session_id: 's5', cwd: ws.cwd },
      ws.env,
    );
    assert.ok(
      result.hookSpecificOutput.additionalContext.includes(
        DELETED_MESSAGE(file),
      ),
    );
    const state = JSON.parse(await fs.readFile(ws.statePath('s5'), 'utf8'));
    assert.equal(state.files[file], undefined);
  } finally {
    await ws.cleanup();
  }
});

test('large files are skipped and report a notice without a diff', async () => {
  const ws = await makeWorkspace();
  try {
    const file = path.join(ws.cwd, 'big.txt');
    await writeWithMtime(file, 'small\n', 1700000000000);
    runHook('PostToolUse', baseInput('s6', ws.cwd, { file_path: file }), ws.env);

    const big = 'a'.repeat(1048577);
    await writeWithMtime(file, big, 1700000005000);
    const result = runHook(
      'UserPromptSubmit',
      { session_id: 's6', cwd: ws.cwd },
      ws.env,
    );
    const context = result.hookSpecificOutput.additionalContext;
    assert.ok(context.includes(LARGE_MESSAGE(file)));
    assert.ok(!context.includes('1\taaa'));

    const state = JSON.parse(await fs.readFile(ws.statePath('s6'), 'utf8'));
    assert.equal(state.files[file], undefined);

    runHook('PostToolUse', baseInput('s6', ws.cwd, { file_path: file }), ws.env);
    const stateAfterPost = JSON.parse(
      await fs.readFile(ws.statePath('s6'), 'utf8'),
    );
    assert.equal(stateAfterPost.files[file], undefined);
  } finally {
    await ws.cleanup();
  }
});

test('PostToolUse removes a previously cached file that becomes too large', async () => {
  const ws = await makeWorkspace();
  try {
    const file = path.join(ws.cwd, 'grow.txt');
    await writeWithMtime(file, 'small\n', 1700000000000);
    runHook('PostToolUse', baseInput('s7', ws.cwd, { file_path: file }), ws.env);
    let state = JSON.parse(await fs.readFile(ws.statePath('s7'), 'utf8'));
    assert.ok(state.files[file]);

    await writeWithMtime(file, 'b'.repeat(1048577), 1700000005000);
    runHook('PostToolUse', baseInput('s7', ws.cwd, { file_path: file }), ws.env);
    state = JSON.parse(await fs.readFile(ws.statePath('s7'), 'utf8'));
    assert.equal(state.files[file], undefined);
  } finally {
    await ws.cleanup();
  }
});

test('per-file line and byte limits fall back to the significant-change notice', async () => {
  const ws = await makeWorkspace();
  try {
    const byLines = path.join(ws.cwd, 'many-lines.txt');
    await writeWithMtime(byLines, 'old\n', 1700000000000);
    runHook('PostToolUse', baseInput('s8', ws.cwd, { file_path: byLines }), ws.env);
    const many = Array.from({ length: 205 }, (_, index) => `row ${index + 1}`).join('\n');
    await writeWithMtime(byLines, `${many}\n`, 1700000005000);

    let result = runHook(
      'UserPromptSubmit',
      { session_id: 's8', cwd: ws.cwd },
      ws.env,
    );
    let context = result.hookSpecificOutput.additionalContext;
    assert.ok(context.includes(SIGNIFICANT_MESSAGE(byLines, 205, 1)));
    assert.ok(!context.includes(DETECTED_PREFIX(byLines)));

    const byBytes = path.join(ws.cwd, 'many-bytes.txt');
    await writeWithMtime(byBytes, 'old\n', 1700000000000);
    runHook('PostToolUse', baseInput('s8', ws.cwd, { file_path: byBytes }), ws.env);
    const wide = Array.from(
      { length: 100 },
      (_, index) => `${String(index + 1).padStart(3, '0')} ${'x'.repeat(100)}`,
    ).join('\n');
    await writeWithMtime(byBytes, `${wide}\n`, 1700000005000);

    result = runHook(
      'UserPromptSubmit',
      { session_id: 's8', cwd: ws.cwd },
      ws.env,
    );
    context = result.hookSpecificOutput.additionalContext;
    assert.ok(context.includes(SIGNIFICANT_MESSAGE(byBytes, 100, 1)));
  } finally {
    await ws.cleanup();
  }
});

test('at most 15 detailed files are included per prompt', async () => {
  const ws = await makeWorkspace();
  try {
    const files = [];
    for (let i = 0; i < 16; i += 1) {
      const file = path.join(ws.cwd, `f${String(i).padStart(2, '0')}.txt`);
      files.push(file);
      await writeWithMtime(file, 'old\n', 1700000000000);
      runHook('PostToolUse', baseInput('s9', ws.cwd, { file_path: file }), ws.env);
    }
    for (const file of files) {
      await writeWithMtime(file, 'new\n', 1700000005000);
    }
    const result = runHook(
      'UserPromptSubmit',
      { session_id: 's9', cwd: ws.cwd },
      ws.env,
    );
    const context = result.hookSpecificOutput.additionalContext;
    const detailed = files.filter((file) => context.includes(DETECTED_PREFIX(file)));
    const omitted = files.filter((file) =>
      context.includes(`${file} ${OMITTED_SUFFIX}`),
    );
    assert.equal(detailed.length, 15);
    assert.equal(omitted.length, 1);
  } finally {
    await ws.cleanup();
  }
});

test('total prompt budget stays within 20 KB and omits overflow files', async () => {
  const ws = await makeWorkspace();
  try {
    const files = [];
    for (let i = 0; i < 6; i += 1) {
      const file = path.join(ws.cwd, `budget-${i}.txt`);
      files.push(file);
      await writeWithMtime(file, 'old\n', 1700000000000);
      runHook('PostToolUse', baseInput('s10', ws.cwd, { file_path: file }), ws.env);
    }
    const replacement = Array.from(
      { length: 100 },
      (_, index) => `${String(index + 1).padStart(3, '0')} ${'y'.repeat(40)}`,
    ).join('\n');
    for (const file of files) {
      await writeWithMtime(file, `${replacement}\n`, 1700000005000);
    }
    const result = runHook(
      'UserPromptSubmit',
      { session_id: 's10', cwd: ws.cwd },
      ws.env,
    );
    const context = result.hookSpecificOutput.additionalContext;
    assert.ok(Buffer.byteLength(context, 'utf8') <= 20480);
    assert.ok(context.includes(OMITTED_SUFFIX));
    assert.ok(files.some((file) => context.includes(DETECTED_PREFIX(file))));
  } finally {
    await ws.cleanup();
  }
});

test('cache is capped at 100 files with LRU eviction', async () => {
  const ws = await makeWorkspace();
  try {
    const state = { files: {} };
    for (let i = 0; i < 100; i += 1) {
      state.files[path.join(ws.cwd, `cached-${i}.txt`)] = {
        content: 'cached\n',
        mtimeMs: 1700000000000,
        lastAccess: i + 1,
      };
    }
    await fs.writeFile(ws.statePath('s11'), JSON.stringify(state), 'utf8');

    const newFile = path.join(ws.cwd, 'new.txt');
    await writeWithMtime(newFile, 'new\n', 1700000000000);
    runHook('PostToolUse', baseInput('s11', ws.cwd, { file_path: newFile }), ws.env);

    const updated = JSON.parse(await fs.readFile(ws.statePath('s11'), 'utf8'));
    const keys = Object.keys(updated.files);
    assert.equal(keys.length, 100);
    assert.equal(updated.files[path.join(ws.cwd, 'cached-0.txt')], undefined);
    assert.ok(updated.files[newFile]);
    assert.ok(updated.files[path.join(ws.cwd, 'cached-1.txt')]);
  } finally {
    await ws.cleanup();
  }
});

test('paths outside cwd and ~ paths are tracked as absolute paths', async () => {
  const ws = await makeWorkspace();
  try {
    const outside = path.join(ws.dir, 'outside.txt');
    await writeWithMtime(outside, 'outside\n', 1700000000000);
    runHook(
      'PostToolUse',
      baseInput('s12', ws.cwd, { file_path: path.join('..', 'outside.txt') }),
      ws.env,
    );
    await writeWithMtime(outside, 'outside changed\n', 1700000005000);
    let result = runHook(
      'UserPromptSubmit',
      { session_id: 's12', cwd: ws.cwd },
      ws.env,
    );
    assert.ok(
      result.hookSpecificOutput.additionalContext.includes(
        DETECTED_PREFIX(outside),
      ),
    );

    const homeFile = path.join(ws.home, 'my_data.txt');
    await writeWithMtime(homeFile, 'home\n', 1700000000000);
    runHook(
      'PostToolUse',
      baseInput('s13', ws.cwd, { file_path: '~/my_data.txt' }),
      ws.env,
    );
    await writeWithMtime(homeFile, 'home changed\n', 1700000005000);
    result = runHook(
      'UserPromptSubmit',
      { session_id: 's13', cwd: ws.cwd },
      ws.env,
    );
    assert.ok(
      result.hookSpecificOutput.additionalContext.includes(
        DETECTED_PREFIX(homeFile),
      ),
    );
  } finally {
    await ws.cleanup();
  }
});

test('parseAtMentions extracts file paths and skips escaped, URL and lone mentions', () => {
  assert.deepEqual(parseAtMentions('что в файле @fact.txt'), ['fact.txt']);
  assert.deepEqual(parseAtMentions('see @fact.txt.'), ['fact.txt']);
  assert.deepEqual(parseAtMentions('(@a.txt) @b.txt, @c.txt'), [
    'a.txt',
    'b.txt',
    'c.txt',
  ]);
  assert.deepEqual(parseAtMentions('@my\\ notes.txt'), ['my notes.txt']);
  assert.deepEqual(parseAtMentions('@dup.txt @dup.txt'), ['dup.txt']);
  assert.deepEqual(parseAtMentions('\\@escaped.txt'), []);
  assert.deepEqual(parseAtMentions('@https://example.com/file.txt'), []);
  assert.deepEqual(parseAtMentions('lone @ and @'), []);
  assert.deepEqual(parseAtMentions(undefined), []);
});

test('@file mentions are tracked without tool hooks and report later external edits', async () => {
  const ws = await makeWorkspace();
  try {
    const file = path.join(ws.cwd, 'data.txt');
    await writeWithMtime(file, 'alpha\r\nbeta\r\n', 1700000000000);

    const mention = {
      session_id: 's16',
      cwd: ws.cwd,
      hook_event_name: 'UserPromptSubmit',
      prompt: 'что в файле @data.txt',
    };
    assert.deepEqual(runHook('UserPromptSubmit', mention, ws.env), {});

    let state = JSON.parse(await fs.readFile(ws.statePath('s16'), 'utf8'));
    assert.equal(state.files[file].content, 'alpha\nbeta\n');
    assert.equal(state.files[file].mtimeMs, 1700000000000);

    await writeWithMtime(file, 'alpha\nBETA-EXTERNAL\n', 1700000005000);
    const result = runHook(
      'UserPromptSubmit',
      { session_id: 's16', cwd: ws.cwd, prompt: 'что изменилось?' },
      ws.env,
    );
    const context = result.hookSpecificOutput.additionalContext;
    assert.ok(context.includes(DETECTED_PREFIX(file)));
    assert.ok(context.includes('2\tBETA-EXTERNAL'));

    state = JSON.parse(await fs.readFile(ws.statePath('s16'), 'utf8'));
    assert.equal(state.files[file].content, 'alpha\nBETA-EXTERNAL\n');
    assert.equal(state.files[file].mtimeMs, 1700000005000);
  } finally {
    await ws.cleanup();
  }
});

test('@mentions resolve escaped spaces, ~ paths, and punctuation boundaries', async () => {
  const ws = await makeWorkspace();
  try {
    const spaced = path.join(ws.cwd, 'my notes.txt');
    const homeFile = path.join(ws.home, 'home file.txt');
    await writeWithMtime(spaced, 'local\n', 1700000000000);
    await writeWithMtime(homeFile, 'home\n', 1700000000000);

    const prompt =
      'see @my\\ notes.txt, @~/home\\ file.txt. @missing.txt @https://example.com/x';
    const result = runHook(
      'UserPromptSubmit',
      {
        session_id: 's17',
        cwd: ws.cwd,
        hook_event_name: 'UserPromptSubmit',
        prompt,
      },
      ws.env,
    );
    assert.deepEqual(result, {});

    const state = JSON.parse(await fs.readFile(ws.statePath('s17'), 'utf8'));
    assert.equal(state.files[spaced].content, 'local\n');
    assert.equal(state.files[homeFile].content, 'home\n');
    assert.equal(
      state.files[path.join(ws.cwd, 'missing.txt')],
      undefined,
    );

    await writeWithMtime(spaced, 'local changed\n', 1700000005000);
    await writeWithMtime(homeFile, 'home changed\n', 1700000005000);
    const next = runHook(
      'UserPromptSubmit',
      { session_id: 's17', cwd: ws.cwd },
      ws.env,
    );
    const context = next.hookSpecificOutput.additionalContext;
    assert.ok(context.includes(DETECTED_PREFIX(spaced)));
    assert.ok(context.includes(DETECTED_PREFIX(homeFile)));
  } finally {
    await ws.cleanup();
  }
});

test('@file mention refreshes the snapshot instead of reporting an immediate diff', async () => {
  const ws = await makeWorkspace();
  try {
    const file = path.join(ws.cwd, 'refresh.txt');
    await writeWithMtime(file, 'v1\n', 1700000000000);
    runHook('PostToolUse', baseInput('s18', ws.cwd, { file_path: file }), ws.env);

    await writeWithMtime(file, 'v2\n', 1700000005000);
    const mentionResult = runHook(
      'UserPromptSubmit',
      {
        session_id: 's18',
        cwd: ws.cwd,
        hook_event_name: 'UserPromptSubmit',
        prompt: 'look at @refresh.txt',
      },
      ws.env,
    );
    assert.deepEqual(mentionResult, {});

    let state = JSON.parse(await fs.readFile(ws.statePath('s18'), 'utf8'));
    assert.equal(state.files[file].content, 'v2\n');
    assert.equal(state.files[file].mtimeMs, 1700000005000);

    await writeWithMtime(file, 'v3\n', 1700000010000);
    const result = runHook(
      'UserPromptSubmit',
      { session_id: 's18', cwd: ws.cwd },
      ws.env,
    );
    const context = result.hookSpecificOutput.additionalContext;
    assert.ok(context.includes(DETECTED_PREFIX(file)));
    assert.ok(context.includes('1\tv3'));
    assert.ok(!context.includes('v1'));
  } finally {
    await ws.cleanup();
  }
});

test('SessionEnd deletes the session state file', async () => {
  const ws = await makeWorkspace();
  try {
    const file = path.join(ws.cwd, 'session.txt');
    await writeWithMtime(file, 'x\n', 1700000000000);
    runHook('PostToolUse', baseInput('s14', ws.cwd, { file_path: file }), ws.env);
    await fs.access(ws.statePath('s14'));

    const result = runHook(
      'SessionEnd',
      { session_id: 's14', cwd: ws.cwd },
      ws.env,
    );
    assert.deepEqual(result, {});
    await assert.rejects(fs.access(ws.statePath('s14')), { code: 'ENOENT' });
  } finally {
    await ws.cleanup();
  }
});

test('event name can come from input when --event is omitted', async () => {
  const ws = await makeWorkspace();
  try {
    const file = path.join(ws.cwd, 'fallback.txt');
    await writeWithMtime(file, 'v1\n', 1700000000000);
    const result = spawnSync(NODE, [WATCHER], {
      input: JSON.stringify(baseInput('s15', ws.cwd, { file_path: file })),
      encoding: 'utf8',
      env: { ...process.env, ...ws.env },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout.trim()), {});
    await fs.access(ws.statePath('s15'));
  } finally {
    await ws.cleanup();
  }
});
