#!/usr/bin/env node
/** Dependency-light source regression; no build, server or persisted test data.
 * Uses the workspace browser tooling's TypeScript parser, not a mock copy of
 * the creation logic. DOM/Vitest + deployed P6/P3 checks remain separate gates.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require(
  process.env.TYPESCRIPT_MODULE || '/mnt/Attached2/aionui-workspace/browser-subagent/node_modules/typescript'
);
const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(
  path.join(root, 'packages/desktop/src/renderer/pages/guid/hooks/useGuidSend.ts'),
  'utf8'
);
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
let payloads = [],
  events = [],
  storage = [];
const folderExports = {};
vm.runInNewContext(
  ts.transpileModule(
    fs.readFileSync(path.join(root, 'packages/desktop/src/renderer/pages/guid/utils/folderIntent.ts'), 'utf8'),
    {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }
  ).outputText,
  { exports: folderExports }
);
const folders = [
  { group_id: 'folder-1', workspace: '/folder-workspace', name: 'Test Folder' },
  { group_id: 'second-folder', workspace: '/second', name: 'Second Folder' },
];
let successes = [];
const mocks = {
  '@/common': {
    ipcBridge: {
      conversation: {
        create: {
          invoke: async (payload) => {
            payloads.push(payload);
            return { id: 'source-test-only' };
          },
        },
      },
    },
  },
  '@/common/types/chatFile': { chatFileRefPath: (x) => x.path },
  '@/renderer/hooks/mcp/catalog': { toSessionMcpServer: (x) => x },
  '@/renderer/utils/emitter': { emitter: { emit: (...args) => events.push(args) } },
  '@/renderer/utils/workspace/workspaceHistory': { updateWorkspaceTime() {} },
  '@arco-design/web-react': { Message: { warning() {}, error() {}, success: (text) => successes.push(text) } },
  '../utils/folderIntent': folderExports,
  react: { useCallback: (fn) => fn, useRef: (value) => ({ current: value }) },
  swr: { mutate: async () => {} },
  '@/renderer/pages/conversation/utils/conversationCreateError': { getConversationCreateErrorMessage: String },
};
const exportsObject = {};
vm.runInNewContext(compiled, {
  exports: exportsObject,
  require: (id) => {
    assert(id in mocks, `Unexpected dependency ${id}`);
    return mocks[id];
  },
  console,
  sessionStorage: { setItem: (...args) => storage.push(args) },
});
(async () => {
  let checks = 0;
  for (const backend of ['aionrs', 'claude']) {
    for (const dir of ['/folder-workspace', '', '/other-workspace']) {
      for (const withIntent of [true, false]) {
        payloads = [];
        events = [];
        storage = [];
        successes = [];
        const deps = {
          folders,
          input: 'P7 source probe',
          files: [],
          dir,
          selectedAssistantId: `bare:${backend}`,
          selectedAssistantBackend: backend,
          current_model: { use_model: 'test' },
          availableMcpServers: [],
          selectedMcpServerIds: [],
          navigate: async () => {},
          t: (key, options) => (options?.name ? `${key}:${options.name}` : key),
          localeKey: 'en-US',
          folderIntent: withIntent ? { workspace: '/folder-workspace', group_id: 'folder-1' } : undefined,
        };
        await exportsObject.useGuidSend(deps).handleSend();
        assert.equal(payloads.length, 1);
        assert.equal(payloads[0].extra.workspace, dir);
        const belongs = withIntent && dir === '/folder-workspace';
        assert.equal(Object.hasOwn(payloads[0].extra, 'group_id'), belongs);
        if (belongs) assert.equal(payloads[0].extra.group_id, 'folder-1');
        assert.equal(successes.length, belongs ? 1 : 0);
        if (belongs) assert.equal(successes[0], 'conversation.history.createdInFolder:Test Folder');
        assert.equal(Boolean(folderExports.resolveGuidFolder(deps.folderIntent, dir, folders)), belongs);
        assert.equal(
          events.some(([event]) => event === 'conversation.folder.reveal'),
          belongs
        );
        assert.equal(events.filter(([event]) => event === 'chat.history.refresh').length, 1);
        assert.equal(storage.length, 1);
        checks++;
      }
    }
  }
  let p8Checks = 0;
  for (const backend of ['aionrs', 'claude']) {
    for (const scenario of ['empty-input', 'deleted', 'foreign', 'renamed', 'failure', 'missing-id']) {
      payloads = [];
      events = [];
      storage = [];
      successes = [];
      const catalog =
        scenario === 'deleted'
          ? []
          : [
              {
                ...folders[0],
                workspace: scenario === 'foreign' ? '/foreign' : '/folder-workspace',
                name: scenario === 'renamed' ? 'Renamed Folder' : 'Test Folder',
              },
            ];
      const deps = {
        input: '',
        files: [],
        dir: '/folder-workspace',
        folders: catalog,
        folderIntent: { workspace: '/folder-workspace', group_id: 'folder-1' },
        selectedAssistantId: `bare:${backend}`,
        selectedAssistantBackend: backend,
        current_model: { use_model: 'test' },
        availableMcpServers: [],
        navigate: async () => {},
        t: (key, options) => (options?.name ? `${key}:${options.name}` : key),
        localeKey: 'en-US',
      };
      const original = mocks['@/common'].ipcBridge.conversation.create.invoke;
      if (scenario === 'failure')
        mocks['@/common'].ipcBridge.conversation.create.invoke = async () => {
          throw new Error('expected failure');
        };
      if (scenario === 'missing-id') mocks['@/common'].ipcBridge.conversation.create.invoke = async () => ({});
      try {
        if (scenario === 'failure')
          await assert.rejects(exportsObject.useGuidSend(deps).handleSend(), /expected failure/);
        else await exportsObject.useGuidSend(deps).handleSend();
      } finally {
        mocks['@/common'].ipcBridge.conversation.create.invoke = original;
      }
      const live = folderExports.resolveGuidFolder(deps.folderIntent, deps.dir, catalog);
      const confirmed = ['empty-input', 'renamed'].includes(scenario);
      assert.equal(successes.length, confirmed ? 1 : 0);
      if (confirmed) assert.equal(successes[0], `conversation.history.createdInFolder:${live.name}`);
      if (payloads.length) assert.equal(payloads[0].extra.group_id, live?.group_id);
      assert.equal(storage.length, 0, 'empty input never stashes a first message');
      p8Checks++;
    }
  }
  console.log(
    `PASS: ${p8Checks} P8 empty-input/catalog/rename/failure/confirmation cases; chip and payload share the real resolver.`
  );
  // Exercise the real input hook with passive effects deliberately withheld.
  // This minimal state runner is not React/DOM verification; it proves the
  // navigation→send boundary without depending on scheduler timing.
  const inputSource = fs.readFileSync(
    path.join(root, 'packages/desktop/src/renderer/pages/guid/hooks/useGuidInput.ts'),
    'utf8'
  );
  const inputCompiled = ts.transpileModule(inputSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const states = [];
  let cursor = 0;
  const inputMocks = {
    react: {
      useState(initial) {
        const slot = cursor++;
        if (!(slot in states)) states[slot] = typeof initial === 'function' ? initial() : initial;
        return [
          states[slot],
          (value) => {
            states[slot] = typeof value === 'function' ? value(states[slot]) : value;
          },
        ];
      },
      useCallback: (fn) => fn,
      useEffect() {}, // Intentionally no passive effects before immediate send.
    },
    '@/common/types/chatFile': { chatFileRefPath: (x) => x.path },
    '@/renderer/hooks/file/useDragUpload': { useDragUpload: () => ({}) },
    '@/renderer/hooks/file/usePasteService': { usePasteService: () => ({}) },
    '@/renderer/services/FileService': {},
    '../utils/caretUtils': {},
  };
  const inputExports = {};
  vm.runInNewContext(inputCompiled, {
    exports: inputExports,
    require: (id) => {
      assert(id in inputMocks, `Unexpected input dependency ${id}`);
      return inputMocks[id];
    },
  });
  const renderInput = (locationState) => {
    cursor = 0;
    return inputExports.useGuidInput({ locationState });
  };
  const firstIntent = { workspace: '/first', group_id: 'first-folder' };
  const secondIntent = { workspace: '/second', group_id: 'second-folder' };
  let input = renderInput(firstIntent);
  assert.equal(input.dir, '/first', 'first render must already carry navigation workspace');
  input.setDir('');
  input = renderInput(firstIntent);
  assert.equal(input.dir, '', 'explicit detach must survive rerender');
  input = renderInput(secondIntent);
  assert.equal(input.dir, '/second', 'same-page navigation must not expose stale dir even before retry');
  payloads = [];
  events = [];
  storage = [];
  await exportsObject
    .useGuidSend({
      input: 'immediate navigation send',
      files: [],
      dir: input.dir,
      folderIntent: input.folderIntent,
      folders,
      selectedAssistantId: 'bare:claude',
      selectedAssistantBackend: 'claude',
      availableMcpServers: [],
      navigate: async () => {},
      t: (x) => x,
      localeKey: 'en-US',
    })
    .handleSend();
  assert.equal(payloads[0].extra.workspace, '/second');
  assert.equal(payloads[0].extra.group_id, 'second-folder');
  input = renderInput(secondIntent);
  input.setDir('/manual');
  input = renderInput(secondIntent);
  assert.equal(input.dir, '/manual', 'manual switch must survive rerender');
  console.log(
    'PASS: input initialization + same-page navigation + immediate real send before passive effects; detach/switch preserved.'
  );
  payloads = [];
  events = [];
  storage = [];
  let historyKey = 'old',
    loadingWrites = 0,
    draftWrites = 0;
  const staleSend = exportsObject.useGuidSend({
    input: 'old page draft',
    files: [],
    dir: '',
    selectedAssistantId: 'bare:claude',
    selectedAssistantBackend: 'claude',
    availableMcpServers: [],
    navigate: async () => {},
    t: (x) => x,
    localeKey: 'en-US',
    isNavigationCurrent: () => historyKey === 'old',
    setLoading: () => loadingWrites++,
    setInput: () => draftWrites++,
  });
  historyKey = 'new'; // Browser has advanced but the old handler is still mounted.
  staleSend.sendMessageHandler();
  await staleSend.handleSend();
  assert.equal(payloads.length, 0, 'obsolete navigation cannot create a root chat');
  assert.equal(loadingWrites, 0, 'obsolete navigation cannot enter loading');
  assert.equal(draftWrites, 0, 'obsolete navigation cannot clear input');
  historyKey = 'old';
  await staleSend.handleSend();
  assert.equal(payloads.length, 1, 'committed navigation can send');
  console.log('PASS: stale router handler rejected at invocation without create/loading/draft cleanup.');
  // Parse every changed TS/TSX file without installing or compiling the app.
  const changed = require('node:child_process')
    .execFileSync('git', ['diff', '--name-only'], { cwd: root, encoding: 'utf8' })
    .trim()
    .split('\n');
  for (const relative of changed.filter((x) => /\.tsx?$/.test(x))) {
    const text = fs.readFileSync(path.join(root, relative), 'utf8');
    const parsed = ts.createSourceFile(relative, text, ts.ScriptTarget.Latest, true);
    assert.equal(parsed.parseDiagnostics.length, 0, `${relative}: syntax diagnostics`);
  }
  console.log(
    `PASS: ${checks} actual useGuidSend creation cases (both backends, attached/detached/switched workspace, with/without folder intent); changed TypeScript syntax clean. No DB/UI mutations.`
  );
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
