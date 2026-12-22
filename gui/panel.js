// Window-half controller for the Review board panel: per-session state, RPC traffic, caching,
// and the panel contribution's render callback. Rendering lives in `view.js`; pure row logic in
// `model.js`.

const model = require("./model");
const view = require("./view");

const RPC_ID = "review-board";
const CACHE_LIMIT = 12;

const panel = {};

function unwrapResponse(json) {
  if (json && typeof json === "object") {
    if (Object.prototype.hasOwnProperty.call(json, "output")) {
      return json.output;
    }
    if (
      json.data &&
      typeof json.data === "object" &&
      Object.prototype.hasOwnProperty.call(json.data, "output")
    ) {
      return json.data.output;
    }
  }
  return json;
}

function rpc(env, method, input, directory) {
  return env.Server.RpcAsync(RPC_ID, method, input || {}, { directory: directory }).then(function (res) {
    if (!res || !res.ok) {
      throw new Error((res && (res.error || res.text)) || "Review board request failed");
    }
    return unwrapResponse(res.json);
  });
}

function errorMessage(error) {
  if (!error) {
    return "Request failed";
  }
  if (error.message) {
    return String(error.message);
  }
  return String(error);
}

function reportError(env, error) {
  const message = errorMessage(error);
  if (env.Toast && typeof env.Toast.Error === "function") {
    env.Toast.Error("Review board", message);
  } else {
    console.error("review-board:", message);
  }
}

function cacheKey(repo, mode, base) {
  return `${repo}\u0000${mode}\u0000${base || ""}`;
}

function rememberLoaded(env, repo, mode, base, value) {
  const key = cacheKey(repo, mode, base);
  env.cache.delete(key);
  env.cache.set(key, value);
  while (env.cache.size > CACHE_LIMIT) {
    const oldest = env.cache.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    env.cache.delete(oldest);
  }
}

function findLoaded(env, repo, mode, base) {
  return env.cache.get(cacheKey(repo, mode, base));
}

function bump(state, side, main) {
  if (side) {
    state.sideVer++;
  }
  if (main) {
    state.mainVer++;
  }
  state.signal.Fire();
}

function bumpBoth(state) {
  bump(state, true, true);
}

function bumpMain(state) {
  bump(state, false, true);
}

function bumpSide(state) {
  bump(state, true, false);
}

function isComments(state) {
  return state.mode === "comments";
}

function currentViewKey(state) {
  return model.viewKey(state.mode, state.snapshot && state.snapshot.id);
}

function commentModeFiles(state) {
  const files = state.snapshot ? state.snapshot.files || [] : [];
  return model.commentFiles(files, state.threads);
}

function selectableFiles(state) {
  if (!state.snapshot) {
    return [];
  }
  return isComments(state) ? commentModeFiles(state) : state.snapshot.files || [];
}

function groupCacheFor(env, state, viewKey) {
  let cached = state.groupsCache[viewKey];
  if (!cached) {
    const stored = env.prefs.read().groups[viewKey];
    cached = stored && typeof stored === "object" ? stored : {};
    state.groupsCache[viewKey] = cached;
  }
  return cached;
}

function rememberSelection(env, state, path) {
  const viewKey = currentViewKey(state);
  if (!viewKey || !path) {
    return;
  }
  env.prefs.update(function (prefs) {
    prefs.selected[viewKey] = path;
  });
}

// --- Loading ----------------------------------------------------------------------------------

function applyLoaded(env, state, value, mode, base) {
  const snapshot = value && value.snapshot ? value.snapshot : null;
  if (!snapshot) {
    return;
  }
  state.snapshot = snapshot;
  state.threads = Array.isArray(value.threads) ? value.threads : [];
  state.threadReview =
    value.threadReview && typeof value.threadReview === "object" ? value.threadReview : {};
  state.viewed = value.viewed && typeof value.viewed === "object" ? value.viewed : {};
  state.settings = model.normalizeSettings(value.settings);
  state.parseToken = `${snapshot.id}|${snapshot.head}|${snapshot.base}|${mode}|${base || ""}`;
  state.phase = "ready";
  state.error = null;
  state.loading = false;
  state.topRow = 0;

  const viewKey = model.viewKey(mode, snapshot.id);
  const allowed = mode === "comments" ? commentModeFiles(state) : snapshot.files || [];
  let valid = false;
  for (let index = 0; index < allowed.length; index++) {
    if (allowed[index].path === state.selected) {
      valid = true;
      break;
    }
  }
  if (!state.selected || !valid) {
    const stored = env.prefs.read().selected[viewKey];
    let storedValid = false;
    if (stored) {
      for (let index = 0; index < allowed.length; index++) {
        if (allowed[index].path === stored) {
          storedValid = true;
          break;
        }
      }
    }
    state.selected = storedValid ? stored : allowed.length ? allowed[0].path : undefined;
  }
  if (!state.loadedOnce) {
    state.loadedOnce = true;
    state.initialScroll = true;
  }
}

function startLoad(env, state, silent) {
  const seq = ++state.loadSeq;
  const mode = state.mode;
  const base = state.base;
  const repo = state.repo;
  if (!silent) {
    state.phase = "loading";
    state.error = null;
    state.loading = true;
  }
  const input = { repo: repo, mode: mode };
  if (mode !== "working" && base) {
    input.base = base;
  }
  const promise = rpc(env, "load", input, repo);
  task.spawn(async function () {
    try {
      const value = await promise;
      if (seq !== state.loadSeq || state.mode !== mode || state.base !== base) {
        return;
      }
      if (!value || !value.snapshot) {
        throw new Error("Empty review response");
      }
      rememberLoaded(env, repo, mode, base, value);
      applyLoaded(env, state, value, mode, base);
      // The server fell back to the default base (the remembered one is gone or is this
      // branch's own remote): forget the stale choice.
      if (mode !== "working" && base && value.snapshot.baseRef && value.snapshot.baseRef !== base) {
        state.base = "";
        env.prefs.update(function (prefs) {
          delete prefs.bases[repo];
        });
      }
      bumpBoth(state);
    } catch (error) {
      if (seq !== state.loadSeq) {
        return;
      }
      state.loading = false;
      if (!silent || !state.snapshot) {
        state.phase = "error";
        state.error = errorMessage(error);
        bumpBoth(state);
      }
    }
  });
}

function refreshState(env, state) {
  const snapshot = state.snapshot;
  if (!snapshot) {
    return Promise.resolve();
  }
  const id = snapshot.id;
  const mode = state.mode;
  const promise = rpc(env, "state", { reviewID: id }, state.repo);
  return promise
    .then(function (main) {
      if (state.snapshot !== snapshot) {
        return;
      }
      let threads = Array.isArray(main.threads) ? main.threads : [];
      let threadReview;
      if (mode === "comments") {
        threadReview = {};
        for (let index = 0; index < threads.length; index++) {
          threadReview[threads[index].id] = id;
        }
        const workingID = `${snapshot.repo}:working`;
        return rpc(env, "state", { reviewID: workingID }, state.repo)
          .then(function (working) {
            const extra = Array.isArray(working.threads) ? working.threads : [];
            for (let index = 0; index < extra.length; index++) {
              threadReview[extra[index].id] = workingID;
              threads.push(extra[index]);
            }
            return { main: main, threads: threads, threadReview: threadReview };
          })
          .catch(function () {
            return { main: main, threads: threads, threadReview: threadReview };
          });
      }
      return { main: main, threads: threads, threadReview: undefined };
    })
    .then(function (result) {
      if (!result || state.snapshot !== snapshot) {
        return;
      }
      const main = result.main;
      state.threads = result.threads;
      state.threadReview = result.threadReview || state.threadReview || {};
      state.viewed = main.viewed && typeof main.viewed === "object" ? main.viewed : state.viewed;
      state.settings = model.normalizeSettings(main.settings);
      rememberLoaded(env, state.repo, state.mode, state.base, {
        snapshot: state.snapshot,
        threads: state.threads,
        threadReview: state.threadReview,
        viewed: state.viewed,
        settings: state.settings,
      });
      bumpBoth(state);
    })
    .catch(function () {});
}

function scheduleRefresh(env, state) {
  if (state.refreshTimer != null) {
    return;
  }
  state.refreshTimer = task.delay(0.05, function () {
    state.refreshTimer = null;
    refreshState(env, state);
  });
}

function scheduleReload(env, state) {
  if (state.reloadTimer != null) {
    return;
  }
  state.reloadTimer = task.delay(0.15, function () {
    state.reloadTimer = null;
    startLoad(env, state, true);
  });
}

// --- Mutations --------------------------------------------------------------------------------

function changeMode(env, state, next) {
  if (state.mode === next || (next !== "working" && next !== "branch" && next !== "comments")) {
    return;
  }
  state.mode = next;
  env.prefs.update(function (prefs) {
    prefs.modes[state.repo] = next;
  });
  state.selected = undefined;
  state.composer = null;
  state.scrollTarget = -1;
  state.initialScroll = true;
  const cached = findLoaded(env, state.repo, next, state.base);
  if (cached) {
    applyLoaded(env, state, cached, next, state.base);
    bumpBoth(state);
    startLoad(env, state, true);
  } else {
    startLoad(env, state, false);
    bumpBoth(state);
  }
}

function changeBase(env, state, next) {
  const base = next || "";
  if (state.base === base) {
    return;
  }
  state.base = base;
  env.prefs.update(function (prefs) {
    if (base) {
      prefs.bases[state.repo] = base;
    } else {
      delete prefs.bases[state.repo];
    }
  });
  state.selected = undefined;
  state.composer = null;
  state.scrollTarget = -1;
  state.initialScroll = true;
  const cached = findLoaded(env, state.repo, state.mode, base);
  if (cached) {
    applyLoaded(env, state, cached, state.mode, base);
    bumpBoth(state);
    startLoad(env, state, true);
  } else {
    startLoad(env, state, false);
    bumpBoth(state);
  }
}

function updateSettings(env, state, patch) {
  const next = model.normalizeSettings(Object.assign({}, state.settings, patch));
  state.settings = next;
  bumpBoth(state);
  const snapshot = state.snapshot;
  if (!snapshot) {
    return Promise.resolve();
  }
  return rpc(env, "settingsSet", { reviewID: snapshot.id, settings: next }, state.repo).catch(function (
    error
  ) {
    reportError(env, error);
  });
}

function selectFile(env, state, path) {
  state.selected = path;
  rememberSelection(env, state, path);
  const index = state.rowIndexByPath ? state.rowIndexByPath[path] : undefined;
  if (index != null && index >= 0) {
    if (state.scrollTarget === index) {
      state.scrollTarget = -1;
      bumpBoth(state);
      task.delay(0.05, function () {
        state.scrollTarget = index;
        bumpBoth(state);
      });
      return;
    }
    state.scrollTarget = index;
  }
  bumpBoth(state);
}

function toggleCollapsed(env, state, path) {
  const files = state.snapshot ? state.snapshot.files || [] : [];
  let file = null;
  for (let index = 0; index < files.length; index++) {
    if (files[index].path === path) {
      file = files[index];
      break;
    }
  }
  const current = model.isCollapsed(file || { path: path, viewedKey: "" }, state);
  state.collapsedFiles = Object.assign({}, state.collapsedFiles, { [path]: !current });
  bumpMain(state);
}

function toggleViewed(env, state, file, nextViewed) {
  const snapshot = state.snapshot;
  if (!snapshot || !file) {
    return;
  }
  const next = nextViewed === true || nextViewed === false ? nextViewed : state.viewed[file.path] !== file.viewedKey;
  const viewed = Object.assign({}, state.viewed);
  if (next) {
    viewed[file.path] = file.viewedKey;
  } else {
    delete viewed[file.path];
  }
  state.viewed = viewed;
  state.collapsedFiles = Object.assign({}, state.collapsedFiles, { [file.path]: next });
  bumpBoth(state);
  rpc(
    env,
    "viewedSet",
    { reviewID: snapshot.id, path: file.path, key: file.viewedKey, viewed: next },
    state.repo
  ).catch(function (error) {
    reportError(env, error);
  });
}

function applyViewedMap(env, state, viewed) {
  const snapshot = state.snapshot;
  if (!snapshot) {
    return;
  }
  state.viewed = viewed;
  bumpBoth(state);
  rpc(env, "viewedSetMany", { reviewID: snapshot.id, viewed: viewed }, state.repo).catch(function (error) {
    reportError(env, error);
  });
}

function setViewedMany(env, state, files, nextViewed) {
  const viewed = Object.assign({}, state.viewed);
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    if (nextViewed) {
      viewed[file.path] = file.viewedKey;
    } else {
      delete viewed[file.path];
    }
  }
  applyViewedMap(env, state, viewed);
}

function markAllViewed(env, state) {
  const snapshot = state.snapshot;
  if (!snapshot) {
    return;
  }
  const viewed = {};
  const files = snapshot.files || [];
  for (let index = 0; index < files.length; index++) {
    viewed[files[index].path] = files[index].viewedKey;
  }
  applyViewedMap(env, state, viewed);
}

function unmarkAllViewed(env, state) {
  applyViewedMap(env, state, {});
}

function toggleSidebar(env, state) {
  state.sidebarOpen = !state.sidebarOpen;
  env.prefs.update(function (prefs) {
    prefs.sidebarOpen = state.sidebarOpen;
  });
  bumpBoth(state);
}

function resizeSidebar(env, state, size) {
  if (typeof size !== "number" || !Number.isFinite(size)) {
    return;
  }
  state.sidebarWidth = Math.max(180, Math.min(520, Math.round(size)));
  if (state.prefsTimer != null) {
    task.cancel(state.prefsTimer);
    state.prefsTimer = null;
  }
  state.prefsTimer = task.delay(0.2, function () {
    state.prefsTimer = null;
    env.prefs.update(function (prefs) {
      prefs.sidebarWidth = state.sidebarWidth;
    });
  });
}

function toggleGroup(env, state, key) {
  const viewKey = currentViewKey(state);
  if (!viewKey) {
    return;
  }
  const current = groupCacheFor(env, state, viewKey);
  const next = Object.assign({}, current);
  next[key] = !current[key];
  state.groupsCache[viewKey] = next;
  env.prefs.update(function (prefs) {
    prefs.groups[viewKey] = next;
  });
  bumpSide(state);
}

function toggleFolder(env, state, folderKey) {
  const viewKey = currentViewKey(state);
  if (!viewKey) {
    return;
  }
  const current = state.closedByView[viewKey] || {};
  const next = Object.assign({}, current);
  next[folderKey] = !current[folderKey];
  state.closedByView[viewKey] = next;
  bumpSide(state);
}

function surfaceName(surface) {
  return surface === "fullscreen" ? "fullscreen" : "panel";
}

function surfaceState(env, state, surface) {
  const key = surfaceName(surface);
  if (!state.surfaces) {
    state.surfaces = {};
  }
  let entry = state.surfaces[key];
  if (entry) {
    return entry;
  }
  const set = env.editorSets && env.editorSets[key];
  const search = set && set.search ? set.search : env.ctx.CreateEditor("");
  const composer = set && set.composer ? set.composer : env.ctx.CreateEditor("");
  let pool = null;
  if (set && set.replies) {
    pool = set.replies;
  } else if (key === "panel" && env.replyEditorPool) {
    pool = env.replyEditorPool;
  }
  entry = {
    search: search,
    composer: composer,
    replyEditors: {},
    replyPool: pool,
  };
  state.surfaces[key] = entry;
  return entry;
}

function composerEditor(env, state, surface) {
  return surfaceState(env, state, surface).composer;
}

function replyEditor(env, state, threadID, surface) {
  const entry = surfaceState(env, state, surface);
  let editor = entry.replyEditors[threadID];
  if (!editor) {
    editor =
      entry.replyPool && entry.replyPool.length
        ? entry.replyPool.pop()
        : env.ctx.CreateEditor("");
    entry.replyEditors[threadID] = editor;
  }
  return editor;
}

function replyStamp(env, state, surface) {
  const entry = surfaceState(env, state, surface);
  let stamp = "";
  for (const id in entry.replyEditors) {
    if (Object.prototype.hasOwnProperty.call(entry.replyEditors, id)) {
      stamp += `${id}:${entry.replyEditors[id].Version()};`;
    }
  }
  return stamp;
}

function ownerOf(state, threadID) {
  return state.threadReview[threadID] || (state.snapshot && state.snapshot.id);
}

function threadByID(state, threadID) {
  for (let index = 0; index < state.threads.length; index++) {
    if (state.threads[index].id === threadID) {
      return state.threads[index];
    }
  }
  return null;
}

function reply(env, state, threadID, surface) {
  const entry = surfaceState(env, state, surface);
  const editor = entry.replyEditors[threadID];
  const id = ownerOf(state, threadID);
  if (!editor || !id) {
    return;
  }
  const text = editor.Text().trim();
  if (!text) {
    return;
  }
  const promise = rpc(
    env,
    "threadReply",
    { reviewID: id, threadID: threadID, text: text, author: "user" },
    state.repo
  );
  task.spawn(async function () {
    try {
      await promise;
      editor.SetText("");
      await refreshState(env, state);
    } catch (error) {
      reportError(env, error);
    }
  });
}

function resolve(env, state, threadID) {
  const id = ownerOf(state, threadID);
  if (!id) {
    return;
  }
  const promise = rpc(
    env,
    "threadResolve",
    { reviewID: id, threadID: threadID, by: "user" },
    state.repo
  );
  task.spawn(async function () {
    try {
      await promise;
      await refreshState(env, state);
    } catch (error) {
      reportError(env, error);
    }
  });
}

function reopen(env, state, threadID) {
  const id = ownerOf(state, threadID);
  if (!id) {
    return;
  }
  const promise = rpc(env, "threadReopen", { reviewID: id, threadID: threadID }, state.repo);
  task.spawn(async function () {
    try {
      await promise;
      await refreshState(env, state);
    } catch (error) {
      reportError(env, error);
    }
  });
}

function deleteThread(env, state, threadID) {
  const id = ownerOf(state, threadID);
  if (!id) {
    return;
  }
  const promise = rpc(env, "threadDelete", { reviewID: id, threadID: threadID }, state.repo);
  task.spawn(async function () {
    try {
      await promise;
      await refreshState(env, state);
    } catch (error) {
      reportError(env, error);
    }
  });
}

function openComposer(env, state, draft, surface) {
  const key = surfaceName(surface);
  const editor = composerEditor(env, state, key);
  editor.SetText("");
  state.composer = Object.assign({ editor: editor, surface: key }, draft);
  bumpMain(state);
  task.delay(0.03, function () {
    if (state.composer && state.composer.surface === key) {
      editor.Focus();
    }
  });
}

function startComment(env, state, file, line, side, lineText, surface) {
  const snapshot = state.snapshot;
  if (!snapshot || !file) {
    return;
  }
  openComposer(
    env,
    state,
    {
      kind: "comment",
      file: file.path,
      line: line,
      side: side,
      viewedKey: file.viewedKey,
      lineText: lineText || "",
    },
    surface
  );
}

function cancelComment(env, state) {
  if (!state.composer) {
    return;
  }
  state.composer = null;
  bumpMain(state);
}

function submitComment(env, state) {
  const composer = state.composer;
  const snapshot = state.snapshot;
  if (!composer || !snapshot) {
    return;
  }
  const editor = composerEditor(env, state, composer.surface);
  const text = editor.Text().trim();
  if (!text) {
    return;
  }
  let promise;
  if (composer.kind === "reply") {
    const id = ownerOf(state, composer.threadId);
    if (!id) {
      return;
    }
    promise = rpc(
      env,
      "threadReply",
      { reviewID: id, threadID: composer.threadId, text: text, author: "user" },
      state.repo
    );
  } else {
    const input = {
      reviewID: snapshot.id,
      file: composer.file,
      side: composer.side,
      line: composer.line,
      text: text,
      viewedKey: composer.viewedKey,
      author: "user",
    };
    if (composer.lineText) {
      input.lineText = composer.lineText;
    }
    promise = rpc(env, "threadCreate", input, state.repo);
  }
  task.spawn(async function () {
    try {
      await promise;
      state.composer = null;
      await refreshState(env, state);
    } catch (error) {
      reportError(env, error);
    }
  });
}

// --- Syntax tokens ----------------------------------------------------------------------------

function ensureTokens(env, state, file, dark) {
  if (!file || !file.patch) {
    return;
  }
  const theme = dark ? "dark" : "light";
  const key = model.tokenKey(state, file, theme);
  if (state.tokens.has(key)) {
    return;
  }
  state.tokens.set(key, { pending: true });
  const snapshot = state.snapshot;
  const input = { repo: state.repo, mode: state.mode, path: file.path, theme: theme };
  if (state.mode !== "working" && state.base) {
    input.base = state.base;
  }
  const promise = rpc(env, "tokens", input, state.repo);
  task.spawn(async function () {
    try {
      const result = await promise;
      if (state.snapshot !== snapshot) {
        return;
      }
      if (!result || result.viewedKey !== file.viewedKey || !Array.isArray(result.lines)) {
        state.tokens.delete(key);
        return;
      }
      state.tokens.set(key, { lines: result.lines, fg: result.fg });
      if (state.tokens.size > 240) {
        const oldest = state.tokens.keys().next().value;
        if (oldest !== undefined) {
          state.tokens.delete(oldest);
        }
      }
      bumpMain(state);
    } catch (error) {
      state.tokens.delete(key);
    }
  });
}

function updateScroll(env, state, key, patch) {
  const previous = state.scrollInfo[key] || {
    fy: 0,
    maxY: 0,
    first: 0,
    visible: 0,
    total: 0,
    scrolled: false,
  };
  const next = Object.assign({}, previous);
  let changed = false;
  for (const field in patch) {
    if (!Object.prototype.hasOwnProperty.call(patch, field)) {
      continue;
    }
    const value = patch[field];
    if (field === "fy") {
      const fy = Math.max(0, Math.min(1, typeof value === "number" ? value : 0));
      if (Math.abs((next.fy || 0) - fy) > 0.0008) {
        next.fy = fy;
        changed = true;
      }
    } else if (next[field] !== value) {
      next[field] = value;
      changed = true;
    }
  }
  if (!changed) {
    return;
  }
  state.scrollInfo[key] = next;
  if (state.scrollFireScheduled) {
    return;
  }
  state.scrollFireScheduled = true;
  task.defer(function () {
    state.scrollFireScheduled = false;
    state.signal.Fire();
  });
}

// --- State ------------------------------------------------------------------------------------

function createActions(env, state) {
  return {
    select: function (path) {
      selectFile(env, state, path);
    },
    toggleCollapsed: function (path) {
      toggleCollapsed(env, state, path);
    },
    toggleViewed: function (file, checked) {
      toggleViewed(env, state, file, checked);
    },
    setViewedMany: function (files, checked) {
      setViewedMany(env, state, files, checked);
    },
    markAllViewed: function () {
      markAllViewed(env, state);
    },
    unmarkAllViewed: function () {
      unmarkAllViewed(env, state);
    },
    toggleGroup: function (key) {
      toggleGroup(env, state, key);
    },
    toggleFolder: function (key) {
      toggleFolder(env, state, key);
    },
    startComment: function (file, line, side, lineText, surface) {
      startComment(env, state, file, line, side, lineText, surface);
    },
    cancelComment: function () {
      cancelComment(env, state);
    },
    submitComment: function () {
      submitComment(env, state);
    },
    replyEditor: function (threadID, surface) {
      return replyEditor(env, state, threadID, surface);
    },
    reply: function (threadID, surface) {
      reply(env, state, threadID, surface);
    },
    resolve: function (threadID) {
      resolve(env, state, threadID);
    },
    reopen: function (threadID) {
      reopen(env, state, threadID);
    },
    deleteThread: function (threadID) {
      deleteThread(env, state, threadID);
    },
    changeMode: function (mode) {
      changeMode(env, state, mode);
    },
    changeBase: function (base) {
      changeBase(env, state, base);
    },
    updateSettings: function (patch) {
      return updateSettings(env, state, patch);
    },
    reload: function () {
      startLoad(env, state, false);
      bumpBoth(state);
    },
    openFullscreen: function () {
      if (env.Dialog && typeof env.Dialog.Open === "function") {
        env.Dialog.Open("fullscreen", { sessionId: state.sessionId, directory: state.repo });
      }
    },
    closeFullscreen: function () {
      if (env.Dialog && typeof env.Dialog.Close === "function") {
        env.Dialog.Close();
      }
    },
    setScroll: function (key, patch) {
      updateScroll(env, state, key, patch);
    },
    toggleSidebar: function () {
      toggleSidebar(env, state);
    },
    resizeSidebar: function (size) {
      resizeSidebar(env, state, size);
    },
    openSettings: function () {
      env.Layout.OpenSettings("review-board");
    },
    ensureTokens: function (file, dark) {
      ensureTokens(env, state, file, dark);
    },
  };
}

function createState(env, props) {
  const repo = props.directory || "";
  const prefs = env.prefs.read();
  const storedMode = prefs.modes[repo];
  const mode = storedMode === "working" || storedMode === "comments" ? storedMode : "branch";
  const base = prefs.bases[repo] || "";
  const storedWidth = typeof prefs.sidebarWidth === "number" ? prefs.sidebarWidth : 300;
  const state = {
    sessionId: props.sessionId,
    repo: repo,
    mode: mode,
    base: base,
    sidebarOpen: prefs.sidebarOpen !== false,
    sidebarWidth: Math.max(180, Math.min(520, Math.round(storedWidth))),
    prefsTimer: null,
    phase: "idle",
    error: null,
    loading: false,
    snapshot: null,
    threads: [],
    threadReview: {},
    viewed: {},
    settings: model.normalizeSettings(model.DEFAULT_SETTINGS),
    selected: undefined,
    composer: null,
    query: "",
    collapsedFiles: {},
    closedByView: {},
    groupsCache: {},
    tokens: new Map(),
    parsed: null,
    parseToken: "",
    loadSeq: 0,
    refreshTimer: null,
    reloadTimer: null,
    surfaces: {},
    composerEditor: null,
    replyEditors: {},
    rowIndexByPath: {},
    topRow: 0,
    scrollInfo: {},
    scrollFireScheduled: false,
    scrollTarget: -1,
    initialScroll: false,
    loadedOnce: false,
    signal: null,
    sideVer: 0,
    mainVer: 0,
    actions: null,
    searchEditor: null,
  };
  state.signal = env.ctx.CreateSignal();
  state.actions = createActions(env, state);
  const baseSurface = surfaceState(env, state, "panel");
  state.searchEditor = baseSurface.search;
  state.composerEditor = baseSurface.composer;
  state.replyEditors = baseSurface.replyEditors;
  return state;
}

function ensureState(env, props) {
  let state = env.states.get(props.sessionId);
  if (!state) {
    state = createState(env, props);
    env.states.set(props.sessionId, state);
  }
  if (state.repo !== (props.directory || "")) {
    state.repo = props.directory || "";
  }
  return state;
}

function searchVersion(env, state, surface) {
  const editor = surfaceState(env, state, surface).search;
  return editor ? editor.Version() : 0;
}

function composerVersion(env, state, surface) {
  const editor = surfaceState(env, state, surface).composer;
  return editor ? editor.Version() : 0;
}

function buildPanel(env, v, state, props, dark, scope, fullscreen, keyPrefix) {
  scope.ui = env.ui;
  scope.env = env;
  scope.view = v;
  scope.state = state;
  scope.props = props;
  scope.dark = dark;
  scope.actions = state.actions;
  scope.model = model;
  scope.ensureTokens = state.actions.ensureTokens;
  scope.sidebarOpen = state.sidebarOpen !== false;
  scope.fullscreen = fullscreen === true;
  const prefix = keyPrefix || "review-board";
  scope.keyPrefix = prefix;
  const surfaceKey = surfaceName(fullscreen === true ? "fullscreen" : "panel");
  scope.surfaceKey = surfaceKey;
  scope.editorSet = surfaceState(env, state, surfaceKey);
  const panelWidth = props.width || 800;
  scope.streamWidth = fullscreen
    ? Math.max(panelWidth, 2000)
    : Math.max(160, panelWidth - (scope.sidebarOpen ? state.sidebarWidth || 0 : 0) - 16);

  const sideVer = `${state.sideVer}:${dark ? "d" : "l"}:${state.settings.treeDensity}:${state.settings.treeView}:${searchVersion(
    env,
    state,
    surfaceKey
  )}`;
  const mainVer = `${state.mainVer}:${dark ? "d" : "l"}:${state.settings.wrap}:${state.settings.treeView}:${
    props.width || 0
  }:${replyStamp(env, state, surfaceKey)}`;

  const sidebar = v.Memo(`${prefix}-side`, sideVer, function () {
    return view.sidebar(scope);
  });
  const sidebarPane = env.ui.box(
    { key: `${prefix}-side-pane`, w: "full", h: "full", minW: 0, minH: 0 },
    [sidebar, view.scrollbar(scope, "tree")]
  );
  const main = v.Memo(`${prefix}-main`, mainVer, function () {
    return view.main(scope);
  });
  const streamParts = [main];
  const stickyHeader = view.stickyHeader(scope);
  if (stickyHeader) {
    streamParts.push(stickyHeader);
  }
  streamParts.push(view.scrollbar(scope, "stream"));
  const streamPane = env.ui.box(
    { key: `${prefix}-stream-pane`, w: "full", grow: 1, minW: 0, minH: 0 },
    streamParts
  );
  const parts = [streamPane];
  if (state.composer && surfaceName(state.composer.surface) === surfaceKey) {
    const draft = state.composer;
    const composerKey = `${composerVersion(env, state, surfaceKey)}:${dark ? "d" : "l"}:${draft.kind}:${
      draft.file
    }:${draft.line}`;
    parts.push(
      v.Memo(`${prefix}-composer`, composerKey, function () {
        return view.composer(scope);
      })
    );
  }
  const mainColumn = env.ui.col(
    { key: "main-column", w: "full", h: "full", grow: 1, minW: 0, minH: 0, fill: "bg-base" },
    parts
  );

  const body = scope.sidebarOpen
    ? env.ui.splitPane(
        {
          key: "review-board-split",
          w: "full",
          grow: 1,
          minH: 0,
          minW: 0,
          dir: "horizontal",
          size: state.sidebarWidth || 300,
          minSize: 180,
          maxSize: 520,
          onResize: function (event) {
            if (event) {
              state.actions.resizeSidebar(event.size);
            }
          },
        },
        [sidebarPane, mainColumn]
      )
    : mainColumn;

  const toolbarVer = `${state.mainVer}:${dark ? "d" : "l"}:${Math.round(props.width || 0)}:${
    state.sidebarOpen ? 1 : 0
  }:${state.mode}:${state.base}`;
  const toolbarNode = v.Memo(`${prefix}-toolbar`, toolbarVer, function () {
    return view.toolbar(scope);
  });

  return env.ui.col({ key: "review-board-root", w: "full", h: "full", fill: "bg-base" }, [
    toolbarNode,
    env.ui.divider({ key: "toolbar-div", color: "border-base" }),
    body,
  ]);
}

function renderPanel(env, v, props, fullscreen, memoKey, keyPrefix) {
  if (!props || !props.sessionId) {
    return env.ui.text("Review board");
  }
  const state = ensureState(env, props);
  if (state.phase === "idle") {
    startLoad(env, state, false);
  }
  const dark = v.dark === true;
  const width = Math.round(props.width || 0);
  const height = Math.round(props.height || 0);
  const surfaceKey = surfaceName(fullscreen === true ? "fullscreen" : "panel");
  const version = `${state.signal.Version()}:${dark ? "d" : "l"}:${width}:${height}:${
    props.active ? 1 : 0
  }:${state.sidebarOpen ? 1 : 0}:${Math.round(state.sidebarWidth || 0)}:${searchVersion(
    env,
    state,
    surfaceKey
  )}:${composerVersion(env, state, surfaceKey)}:${replyStamp(env, state, surfaceKey)}`;
  return v.Memo(memoKey, version, function () {
    const scope = {};
    return buildPanel(env, v, state, props, dark, scope, fullscreen, keyPrefix);
  });
}

panel.render = function (env, v, props) {
  return renderPanel(env, v, props, false, "review-board-panel", "review-board");
};

panel.renderFullscreen = function (env, v, data) {
  const routed = env.Sessions && typeof env.Sessions.Routed === "function" ? env.Sessions.Routed() : null;
  const sessionId = (data && data.sessionId) || (routed && routed.id) || "fullscreen";
  const directory = (data && data.directory) || (routed && routed.directory) || "";
  return renderPanel(
    env,
    v,
    { sessionId: sessionId, directory: directory, width: 1400, height: 900, active: true },
    true,
    "review-board-fullscreen",
    "review-board-fullscreen"
  );
};

panel.onServerEvent = function (env, event) {
  if (!event || typeof event.type !== "string" || event.type.indexOf("rpc.review-board.") !== 0) {
    return;
  }
  const data = event.data || {};
  const reviewID = data.reviewID;
  if (!reviewID) {
    return;
  }
  env.states.forEach(function (state) {
    const snapshot = state.snapshot;
    if (!snapshot) {
      return;
    }
    let matches = snapshot.id === reviewID;
    if (!matches && state.mode === "comments") {
      matches = `${snapshot.repo}:working` === reviewID;
    }
    if (!matches) {
      return;
    }
    if (data.files) {
      scheduleReload(env, state);
    } else {
      scheduleRefresh(env, state);
    }
  });
};

panel.onThemeChanged = function (env) {
  // The render reads view.dark, so the host redraws on its own; tokenization per theme is
  // requested lazily when rows are built for the new theme.
  void env;
};

panel.dispose = function (env) {
  env.states.forEach(function (state) {
    if (state.refreshTimer != null) {
      task.cancel(state.refreshTimer);
      state.refreshTimer = null;
    }
    if (state.reloadTimer != null) {
      task.cancel(state.reloadTimer);
      state.reloadTimer = null;
    }
  });
  env.states.clear();
};

panel.updateSettings = updateSettings;
panel.findStateByRepo = function (env, repo) {
  let found = null;
  env.states.forEach(function (state) {
    if (!found && state.repo === repo) {
      found = state;
    }
  });
  return found;
};

module.exports = panel;
