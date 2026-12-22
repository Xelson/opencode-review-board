// Node tests for the native GUI's pure logic and a smoke render of the panel with a mock host.
// Run with `npm test`. The Psychoscript files are CommonJS inside an ESM package, so they are
// evaluated through the small loader below.

import fs from "node:fs"
import path from "node:path"
import vm from "node:vm"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

function createLoader(mocks) {
  const cache = new Map()
  function loadFile(file) {
    const absolute = path.resolve(file)
    if (cache.has(absolute)) return cache.get(absolute).exports
    const source = fs.readFileSync(absolute, "utf8")
    const module = { exports: {} }
    cache.set(absolute, module)
    const dirname = path.dirname(absolute)
    function localRequire(spec) {
      if (Object.prototype.hasOwnProperty.call(mocks, spec)) return mocks[spec]
      if (spec.startsWith(".")) {
        let resolved = path.resolve(dirname, spec)
        if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) resolved += ".js"
        if (!fs.existsSync(resolved)) resolved += ".js"
        if (!fs.existsSync(resolved)) throw new Error(`Cannot resolve ${spec} from ${absolute}`)
        return loadFile(resolved)
      }
      throw new Error(`Unexpected require(${spec}) from ${absolute}`)
    }
    const wrapper = vm.runInThisContext(
      `(function (exports, require, module, __filename, __dirname) {\n${source}\n})`,
      { filename: absolute }
    )
    wrapper(module.exports, localRequire, module, absolute, dirname)
    return module.exports
  }
  return loadFile
}

const mocks = {}
const loadFile = createLoader(mocks)
const model = loadFile(path.join(root, "gui/model.js"))
mocks["./model"] = model

// --- model tests ------------------------------------------------------------------------------

const patch = [
  "diff --git a/a.ts b/a.ts",
  "--- a/a.ts",
  "+++ b/a.ts",
  "@@ -1,3 +1,4 @@",
  " ctx",
  "-old",
  "+new",
  "+added",
  " ctx2",
  "@@ -10,2 +11,1 @@",
  "-x",
  "+y",
].join("\n")

const hunks = model.parsePatch(patch)
assert.equal(hunks.length, 2)
assert.equal(hunks[0].rows.length, 5)
assert.deepEqual(hunks[0].rows.map((row) => row.kind), ["context", "del", "add", "add", "context"])
assert.equal(hunks[0].rows[1].oldLine, 2)
assert.equal(hunks[0].rows[2].newLine, 2)
assert.equal(hunks[1].newStart, 11)

const files = [
  { id: "src/a.ts", path: "src/a.ts", status: "modified", additions: 2, deletions: 1, patch, viewedKey: "k1" },
  { id: "docs/readme.md", path: "docs/readme.md", status: "added", additions: 1, deletions: 0, patch: "", viewedKey: "k2" },
  { id: "src/b.ts", path: "src/b.ts", status: "modified", additions: 1, deletions: 1, patch, viewedKey: "k3" },
]

assert.deepEqual(
  model.orderFiles(files, "flat").map((file) => file.path),
  ["src/a.ts", "docs/readme.md", "src/b.ts"]
)
assert.deepEqual(
  model.orderFiles(files, "tree").map((file) => file.path),
  ["docs/readme.md", "src/a.ts", "src/b.ts"]
)

const threads = [
  { id: "t1", file: "src/a.ts", side: "additions", line: 2, status: "open", messages: [], createdAt: 1 },
  { id: "t2", file: "src/a.ts", side: "additions", line: 5, status: "open", messages: [], createdAt: 1 },
  { id: "t3", file: "src/a.ts", side: "additions", line: 50, status: "resolved", messages: [], createdAt: 1 },
  { id: "t4", file: "src/b.ts", side: "additions", line: 2, status: "resolved", messages: [], createdAt: 1 },
  { id: "t5", file: "gone/file.ts", side: "additions", line: 3, status: "open", messages: [], createdAt: 1 },
]
const states = model.commentStates(threads)
assert.equal(states.get("src/a.ts").unresolved, 2)
assert.equal(states.get("src/a.ts").resolved, 1)

const state = {
  mode: "branch",
  base: "",
  snapshot: { id: "repo:branch", repo: "repo", base: "baseSha", head: "headSha", files },
  threads,
  viewed: {},
  settings: model.DEFAULT_SETTINGS,
  collapsedFiles: {},
  parsed: null,
}
const stream = model.buildStreamRows(state)
const kinds = stream.rows.map((row) => row.kind)
assert.equal(kinds[0], "header")
// t1 is attached after the "new" row; t2 is between hunks, so it pins to the end of hunk 1.
const t1 = stream.rows.findIndex((row) => row.kind === "thread" && row.thread.id === "t1")
const t2 = stream.rows.findIndex((row) => row.kind === "thread" && row.thread.id === "t2")
const t3 = stream.rows.findIndex((row) => row.kind === "thread" && row.thread.id === "t3")
assert.ok(t1 > 0 && stream.rows[t1 - 1].kind === "line" && stream.rows[t1 - 1].text === "new")
assert.ok(stream.rows[t2 - 1].kind === "detached-label")
assert.ok(stream.rows[t2 - 2].text === "ctx2")
assert.ok(stream.rows[t3 - 2].text === "y")
assert.equal(stream.rows.some((row) => row.kind === "thread" && row.thread.id === "t4"), true)

// Comments view: only files with comments, unresolved before resolved, orphan included.
const comments = {
  ...state,
  mode: "comments",
  threads: [
    ...threads,
    { id: "t6", file: "src/a.ts", side: "additions", line: 2, status: "resolved", messages: [], createdAt: 1 },
  ],
}
const commentStream = model.buildStreamRows(comments)
const headerPaths = commentStream.rows.filter((row) => row.kind === "header").map((row) => row.file.path)
assert.deepEqual(headerPaths, ["src/a.ts", "gone/file.ts", "src/b.ts"])
const orphanHeader = commentStream.rows.find((row) => row.kind === "header" && row.file.missing)
assert.ok(orphanHeader)
const orphanThreadIndex = commentStream.rows.findIndex((row) => row.kind === "thread" && row.thread.id === "t5")
assert.ok(orphanThreadIndex > 0)

// Tree groups: Viewed / Not viewed, or Unresolved / Resolved in comments view.
const viewedGrouped = model.treeGroups({
  files,
  threads,
  viewed: { "src/a.ts": "k1" },
  settings: model.DEFAULT_SETTINGS,
  commentsView: false,
  collapsed: {},
  query: "",
  groupViewed: true,
})
assert.equal(viewedGrouped.groups[0].title, "Viewed")
assert.deepEqual(viewedGrouped.groups[0].files.map((f) => f.path), ["src/a.ts"])
assert.equal(viewedGrouped.groups[1].title, "Not viewed")
const commentFiles = model.commentFiles(files, comments.threads)
assert.equal(commentFiles.length, 3)
const commentGrouped = model.treeGroups({
  files: commentFiles,
  threads: comments.threads,
  viewed: {},
  settings: model.DEFAULT_SETTINGS,
  commentsView: true,
  collapsed: {},
  query: "",
  groupViewed: true,
})
assert.deepEqual(commentGrouped.groups.map((g) => g.title), ["Unresolved", "Resolved"])
assert.equal(commentGrouped.groups[0].count, 2)

// Tree rows: folders collapse.
const treeRows = model.buildTreeRows(commentGrouped.groups, "tree", {})
assert.ok(treeRows.some((row) => row.kind === "section"))
assert.ok(treeRows.some((row) => row.kind === "folder" && row.node.name === "src"))
const collapsedTree = model.buildTreeRows(commentGrouped.groups, "tree", { "unresolved:folder:src/": true })
assert.equal(collapsedTree.some((row) => row.kind === "folder" && row.node.name === "uni" ), false)

// --- smoke render with a mock host ------------------------------------------------------------

function makeSignal() {
  const listeners = []
  const signal = {
    version: 0,
    Version() {
      return signal.version
    },
    Fire(...args) {
      signal.version++
      for (const listener of listeners.slice()) listener(...args)
    },
    Connect(callback) {
      listeners.push(callback)
      return { disconnect() {} }
    },
    Once(callback) {
      listeners.push(callback)
      return { disconnect() {} }
    },
  }
  return signal
}

const calls = []
let replyID = 0
const uiMock = new Proxy(
  {
    hex(value) {
      return value
    },
  },
  {
    get(target, name) {
      if (name in target) return target[name]
      if (typeof name !== "string") return undefined
      return (...args) => ({ type: name, args: args.map((arg) => (arg === undefined ? null : arg)) })
    },
  }
)
mocks["@opencode/ui"] = uiMock
mocks["@opencode/plugin"] = { defineWindow: (setup) => ({ setup }), contract: "1.21" }

const loaded = new Map()
function fakeReview(repo, mode, base) {
  const id = `${repo}:branch`
  const threads = [
    {
      id: "thr-1",
      file: "src/a.ts",
      side: "additions",
      line: 2,
      anchor: { viewedKey: "k1" },
      status: "open",
      messages: [{ id: "m1", author: "user", text: "First **comment**", createdAt: 1700000000000 }],
      createdAt: 1700000000000,
    },
  ]
  return {
    snapshot: {
      id: mode === "working" ? `${repo}:working` : id,
      mode,
      repo,
      base: "baseSha",
      head: "headSha",
      baseRef: "origin/master",
      dirty: true,
      baseOptions: [
        { ref: "origin/master", group: "default" },
        { ref: "origin/fix", group: "parent" },
        { ref: "origin/other", group: "other" },
      ],
      files,
    },
    threads: mode === "working" ? [] : threads,
    viewed: loaded.get("viewed") || {},
    settings: loaded.get("settings") || model.DEFAULT_SETTINGS,
    threadReview: mode === "comments" ? { "thr-1": id } : undefined,
  }
}

const storeValue = StoreValueLike({ modes: {}, bases: {}, groups: {}, selected: {} })
function StoreValueLike(initial) {
  let value = initial
  const signal = makeSignal()
  return {
    Get: () => value,
    Set: (next) => {
      value = next
      signal.Fire(next)
    },
    Version: () => signal.Version(),
    Changed: signal,
  }
}

const env = {
  ui: uiMock,
  states: new Map(),
  cache: new Map(),
  ctx: {
    CreateSignal: makeSignal,
    CreateEditor(initial) {
      const signal = makeSignal()
      let text = initial || ""
      return {
        Text: () => text,
        SetText: (next) => {
          text = next
          signal.Fire(text)
        },
        Focus() {},
        Blur() {},
        SelectAll() {},
        Version: () => signal.Version(),
        Changed: signal,
        Submitted: makeSignal(),
      }
    },
  },
  Server: {
    RpcAsync(rpcId, method, input) {
      calls.push({ method, input })
      if (method === "load") {
        const mode = input.mode || "branch"
        return Promise.resolve({ ok: true, status: 200, json: fakeReview(input.repo, mode, input.base || "") })
      }
      if (method === "state") {
        if (input.reviewID.endsWith(":working")) {
          return Promise.resolve({ ok: true, status: 200, json: { threads: [], viewed: {}, settings: model.DEFAULT_SETTINGS } })
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: { threads: fakeReview("repo", "branch", "").threads, viewed: loaded.get("viewed") || {}, settings: loaded.get("settings") || model.DEFAULT_SETTINGS },
        })
      }
      if (method === "tokens") {
        return Promise.resolve({ ok: true, status: 200, json: { viewedKey: "k1", theme: input.theme, lines: [[["ctx", "#fff", 0]]] } })
      }
      if (method === "load" || method === "threadCreate") {
        return Promise.resolve({ ok: true, status: 200, json: { thread: { id: "new" } } })
      }
      if (method === "threadCreate") {
        return Promise.resolve({ ok: true, status: 200, json: { thread: { id: "new" } } })
      }
      return Promise.resolve({ ok: true, status: 200, json: { ok: true } })
    },
    OnEvent() {
      return { Connect: () => ({}) }
    },
  },
  Layout: {
    PanelSidebar: () => ({ opened: true }),
    OpenSettings: (id) => calls.push({ method: "openSettings", input: id }),
    OpenPanel: (id) => calls.push({ method: "openPanel", input: id }),
  },
  Sessions: { Routed: () => ({ directory: "repo", id: "ses_1" }), RoutedChanged: makeSignal() },
  Dialog: {
    Open: (id, data) => calls.push({ method: "dialogOpen", input: [id, data] }),
    Close: () => calls.push({ method: "dialogClose" }),
  },
  Toast: { Error: (...args) => calls.push({ method: "toast", input: args }) },
  panel: null,
}
env.prefs = {
  read() {
    const value = storeValue.Get()
    return {
      modes: value.modes || {},
      bases: value.bases || {},
      groups: value.groups || {},
      selected: value.selected || {},
    }
  },
  update(mutate) {
    const current = env.prefs.read()
    const next = {
      modes: { ...current.modes },
      bases: { ...current.bases },
      groups: { ...current.groups },
      selected: { ...current.selected },
    }
    mutate(next)
    storeValue.Set(next)
  },
}

const pending = []
globalThis.task = {
  spawn(fn, ...args) {
    const result = Promise.resolve().then(() => fn(...args))
    pending.push(result)
    return { cancel() {} }
  },
  defer(fn) {
    const result = Promise.resolve().then(() => fn())
    pending.push(result)
    return { cancel() {} }
  },
  delay(seconds, fn) {
    const handle = setTimeout(fn, Math.max(0, seconds * 1000))
    return { cancel: () => clearTimeout(handle) }
  },
  cancel() {},
  wait: () => Promise.resolve(0),
}

async function flush() {
  for (let index = 0; index < 6; index++) {
    await Promise.resolve()
    await new Promise((resolve) => setImmediate(resolve))
  }
}

const panel = loadFile(path.join(root, "gui/panel.js"))
const settingsModule = loadFile(path.join(root, "gui/settings.js"))
env.panel = panel

const fakeView = {
  dark: true,
  Memo(key, version, build) {
    return build()
  },
  Handler(callback) {
    return callback
  },
}

let tree = panel.render(env, fakeView, {
  sessionId: "ses_1",
  directory: "repo",
  width: 900,
  height: 700,
  active: true,
})
await flush()
tree = panel.render(env, fakeView, {
  sessionId: "ses_1",
  directory: "repo",
  width: 900,
  height: 700,
  active: true,
})
const stateRef = env.states.get("ses_1")
assert.ok(stateRef, "state created")
assert.equal(stateRef.phase, "ready", `phase ${stateRef.phase} err ${stateRef.error}`)
assert.equal(stateRef.selected, "src/a.ts")

// Basic node sanity: toolbar, tree list and stream list are present.
function walk(node, visit, depth = 0) {
  if (!node || typeof node !== "object" || depth > 40) return
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit, depth + 1)
    return
  }
  if (typeof node.type === "string") {
    visit(node)
    if (node.type === "virtualList" && node.args[0] && typeof node.args[0].renderRow === "function") {
      const props = node.args[0]
      for (let index = 0; index < Math.min(props.count, 80); index++) {
        walk(props.renderRow(index), visit, depth + 1)
      }
    }
  }
  for (const arg of node.args || []) walk(arg, visit, depth + 1)
}
const types = new Set()
walk(tree, (node) => types.add(node.type))
for (const expected of ["splitPane", "virtualList", "select", "iconButton", "checkbox", "divider"]) {
  assert.ok(types.has(expected), `expected ${expected} in ${[...types].join(", ")}`)
}

// Filtering reads the editor text during render (filter fields do not fire Changed).
stateRef.searchEditor.SetText("readme")
tree = panel.render(env, fakeView, {
  sessionId: "ses_1",
  directory: "repo",
  width: 900,
  height: 700,
  active: true,
})
let filterCountText = false
walk(tree, (node) => {
  if (node.type === "text" && node.args[0] === "1 / 3") filterCountText = true
})
assert.ok(filterCountText, "filter input narrows the tree by current editor text")
stateRef.searchEditor.SetText("")

// A scrolled stream pins the current file's header at the top.
stateRef.topRow = 1
stateRef.scrollInfo["review-board:stream"] = { atTop: false, fy: 0.1 }
tree = panel.render(env, fakeView, {
  sessionId: "ses_1",
  directory: "repo",
  width: 900,
  height: 700,
  active: true,
})
let stickyHeader = false
walk(tree, (node) => {
  if (node.type === "box" && node.args[0] && node.args[0].key === "review-board-sticky-header") {
    stickyHeader = true
  }
})
assert.ok(stickyHeader, "file header sticks to the top of the stream")
stateRef.topRow = 0
stateRef.scrollInfo = {}

// Select a file and mark it viewed.
stateRef.actions.select("src/b.ts")
stateRef.actions.toggleViewed(stateRef.snapshot.files.find((file) => file.path === "src/a.ts"), true)
await flush()
assert.equal(stateRef.selected, "src/b.ts")
assert.equal(stateRef.viewed["src/a.ts"], "k1")
assert.ok(calls.some((call) => call.method === "viewedSet"))
const selectedIndex = stateRef.rowIndexByPath["src/b.ts"]
assert.equal(stateRef.scrollTarget, selectedIndex)

// Open the composer on a line and submit a comment.
panel.render(env, fakeView, { sessionId: "ses_1", directory: "repo", width: 900, height: 700, active: true })
const lineRow = stateRef.actions
stateRef.actions.startComment(stateRef.snapshot.files[0], 2, "additions", "new")
await flush()
panel.render(env, fakeView, { sessionId: "ses_1", directory: "repo", width: 900, height: 700, active: true })
assert.ok(stateRef.composer)
stateRef.composer.editor.SetText("Please fix this")
stateRef.actions.submitComment()
await flush()
assert.ok(calls.some((call) => call.method === "threadCreate" && call.input.text === "Please fix this"))
assert.equal(stateRef.composer, null)

// Reply inline, then resolve the loaded thread.
stateRef.actions.replyEditor("thr-1").SetText("Replied")
stateRef.actions.reply("thr-1")
await flush()
assert.ok(calls.some((call) => call.method === "threadReply" && call.input.text === "Replied"))
stateRef.actions.resolve("thr-1")
await flush()
assert.ok(calls.some((call) => call.method === "threadResolve" && call.input.threadID === "thr-1"))

// Switch to the comments view and render it.
stateRef.actions.changeMode("comments")
await flush()
tree = panel.render(env, fakeView, { sessionId: "ses_1", directory: "repo", width: 900, height: 700, active: true })
await flush()
tree = panel.render(env, fakeView, { sessionId: "ses_1", directory: "repo", width: 900, height: 700, active: true })
assert.equal(stateRef.mode, "comments")
assert.ok(calls.some((call) => call.method === "load" && call.input.mode === "comments"))

// Settings page renders.
const page = settingsModule.page(env)
const pageTree = page.render(fakeView)
walk(pageTree, (node) => types.add(node.type))
assert.ok(pageTree)

// Tree rows respect density changes without crashing.
stateRef.actions.updateSettings({ treeDensity: "relaxed", wrap: true })
await flush()
panel.render(env, fakeView, { sessionId: "ses_1", directory: "repo", width: 900, height: 700, active: true })
assert.ok(calls.some((call) => call.method === "settingsSet"))

// Fullscreen dialog reuses the same state.
stateRef.actions.openFullscreen()
await flush()
const fullTree = panel.renderFullscreen(env, fakeView, { sessionId: "ses_1", directory: "repo" })
assert.ok(fullTree)
assert.ok(calls.some((call) => call.method === "dialogOpen" && call.input[0] === "fullscreen"))
stateRef.actions.closeFullscreen()
assert.ok(calls.some((call) => call.method === "dialogClose"))

console.log("review-board tests passed")
