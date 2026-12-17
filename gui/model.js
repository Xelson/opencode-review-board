// Pure review-board logic for the native OpenCode Desktop panel. No host services in here, so
// the row builders can be tested in Node. CommonJS: the desktop loads these files directly.

const model = {};

const DEFAULT_SETTINGS = {
  treeView: "tree",
  treeDensity: "compact",
  groupViewed: true,
  wrap: false,
};

model.DEFAULT_SETTINGS = DEFAULT_SETTINGS;

model.normalizeSettings = function (value) {
  const settings = value && typeof value === "object" ? value : {};
  return {
    treeView: settings.treeView === "flat" ? "flat" : "tree",
    treeDensity:
      settings.treeDensity === "relaxed" || settings.treeDensity === "default"
        ? settings.treeDensity
        : "compact",
    groupViewed: settings.groupViewed !== false,
    wrap: settings.wrap === true,
  };
};

model.viewKey = function (mode, snapshotId) {
  if (!snapshotId) {
    return undefined;
  }
  return mode === "comments" ? `${snapshotId}:comments` : snapshotId;
};

model.tokenKey = function (state, file, theme) {
  const snapshot = state.snapshot;
  return [
    state.mode,
    state.base || "",
    snapshot ? snapshot.id : "",
    snapshot ? snapshot.base : "",
    snapshot ? snapshot.head : "",
    file.path,
    file.viewedKey,
    theme,
  ].join("\u0000");
};

model.isViewed = function (file, viewed) {
  return !!viewed && viewed[file.path] === file.viewedKey;
};

/** Splits a unified git patch into hunks of typed rows. Kept in step with `src/server/tokens.ts`. */
model.parsePatch = function (patch) {
  const hunks = [];
  let hunk = null;
  let oldLine = 0;
  let newLine = 0;
  if (!patch) {
    return hunks;
  }
  const lines = patch.split("\n");
  for (let index = 0; index < lines.length; index++) {
    let line = lines[index];
    if (line.charAt(line.length - 1) === "\r") {
      line = line.slice(0, -1);
    }
    if (line.slice(0, 3) === "@@ ") {
      const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (!match) {
        continue;
      }
      oldLine = Number(match[1]);
      newLine = Number(match[3]);
      hunk = {
        oldStart: oldLine,
        oldCount: match[2] === undefined ? 1 : Number(match[2]),
        newStart: newLine,
        newCount: match[4] === undefined ? 1 : Number(match[4]),
        rows: [],
      };
      hunks.push(hunk);
      continue;
    }
    if (!hunk) {
      continue;
    }
    const mark = line.charAt(0);
    if (mark === " ") {
      hunk.rows.push({ kind: "context", oldLine, newLine, text: line.slice(1) });
      oldLine++;
      newLine++;
    } else if (mark === "-") {
      hunk.rows.push({ kind: "del", oldLine, newLine: 0, text: line.slice(1) });
      oldLine++;
    } else if (mark === "+") {
      hunk.rows.push({ kind: "add", oldLine: 0, newLine, text: line.slice(1) });
      newLine++;
    }
  }
  return hunks;
};

/** Comment counts per file, used by the "Commented files" view. */
model.commentStates = function (threads) {
  const states = new Map();
  if (!threads) {
    return states;
  }
  for (let index = 0; index < threads.length; index++) {
    const thread = threads[index];
    let state = states.get(thread.file);
    if (!state) {
      state = { unresolved: 0, resolved: 0 };
      states.set(thread.file, state);
    }
    if (thread.status === "resolved") {
      state.resolved++;
    } else {
      state.unresolved++;
    }
  }
  return states;
};

model.threadsByFile = function (threads) {
  const map = new Map();
  if (!threads) {
    return map;
  }
  for (let index = 0; index < threads.length; index++) {
    const thread = threads[index];
    const list = map.get(thread.file);
    if (list) {
      list.push(thread);
    } else {
      map.set(thread.file, [thread]);
    }
  }
  return map;
};

/** Files with comments: the diff's own files plus files whose diff is gone (orphans). */
model.commentFiles = function (files, threads, states) {
  const byPath = model.commentStates(threads);
  const seen = {};
  const result = [];
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    if (byPath.has(file.path)) {
      result.push(file);
      seen[file.path] = true;
    }
  }
  const orphans = [];
  byPath.forEach(function (state, path) {
    if (!seen[path]) {
      orphans.push({
        id: path,
        path: path,
        status: "modified",
        additions: 0,
        deletions: 0,
        patch: "",
        viewedKey: "",
        missing: true,
      });
    }
  });
  orphans.sort(function (a, b) {
    return a.path.localeCompare(b.path);
  });
  const merged = result.concat(orphans);
  merged.sort(function (a, b) {
    return a.path.localeCompare(b.path);
  });
  return merged;
};

/** Order used for the diff stream: tree order (folders first) or plain path order. */
model.orderFiles = function (files, view) {
  if (view === "flat") {
    return files.slice();
  }
  return model.flattenTree(model.buildTree(files));
};

model.buildTree = function (files) {
  const roots = [];
  const folders = new Map();

  function folder(path, name, parent) {
    let node = folders.get(path);
    if (!node) {
      node = { kind: "folder", path: path, name: name, files: [], children: [] };
      folders.set(path, node);
      parent.push(node);
    }
    return node;
  }

  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    const parts = file.path.split("/");
    let parent = roots;
    let prefix = "";
    for (let depth = 0; depth < parts.length; depth++) {
      const part = parts[depth];
      prefix += (depth === 0 ? "" : "/") + part;
      if (depth === parts.length - 1) {
        parent.push({ kind: "file", path: file.path, name: part, file: file, files: [file], children: [], depth: depth });
      } else {
        const node = folder(prefix + "/", part, parent);
        parent = node.children;
      }
    }
  }

  function sort(nodes) {
    nodes.sort(function (a, b) {
      if (a.kind !== b.kind) {
        return a.kind === "folder" ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });
    for (let index = 0; index < nodes.length; index++) {
      sort(nodes[index].children);
    }
  }
  sort(roots);

  function collect(node) {
    if (node.kind === "file") {
      return node.files;
    }
    const collected = [];
    for (let index = 0; index < node.children.length; index++) {
      const files = collect(node.children[index]);
      for (let inner = 0; inner < files.length; inner++) {
        collected.push(files[inner]);
      }
    }
    node.files = collected;
    return collected;
  }
  for (let index = 0; index < roots.length; index++) {
    collect(roots[index]);
  }
  return roots;
};

model.flattenTree = function (roots) {
  const result = [];
  function walk(nodes) {
    for (let index = 0; index < nodes.length; index++) {
      const node = nodes[index];
      if (node.kind === "file") {
        result.push(node.file);
      } else {
        walk(node.children);
      }
    }
  }
  walk(roots);
  return result;
};

/** Groups for the sidebar tree: Viewed/Not viewed, or Unresolved/Resolved in the comments view. */
model.treeGroups = function (opts) {
  const files = opts.files;
  const query = (opts.query || "").trim().toLowerCase();
  const filtered = query
    ? files.filter(function (file) {
        return file.path.toLowerCase().indexOf(query) !== -1;
      })
    : files;
  const collapsed = opts.collapsed || {};

  if (opts.commentsView) {
    const states = model.commentStates(opts.threads);
    const unresolved = [];
    const resolved = [];
    for (let index = 0; index < filtered.length; index++) {
      const file = filtered[index];
      const state = states.get(file.path);
      if (!state) {
        continue;
      }
      if (state.unresolved > 0) {
        unresolved.push(file);
      } else {
        resolved.push(file);
      }
    }
    const sections = [];
    if (unresolved.length) {
      sections.push({
        key: "unresolved",
        title: "Unresolved",
        count: unresolved.length,
        collapsed: !!collapsed.unresolved,
        files: collapsed.unresolved ? [] : unresolved,
      });
    }
    if (resolved.length) {
      sections.push({
        key: "resolved",
        title: "Resolved",
        count: resolved.length,
        collapsed: !!collapsed.resolved,
        files: collapsed.resolved ? [] : resolved,
      });
    }
    return { filtered: filtered, groups: sections };
  }

  const viewed = opts.viewed || {};
  const isViewed = function (file) {
    return viewed[file.path] === file.viewedKey;
  };
  if (query || !opts.groupViewed) {
    return { filtered: filtered, groups: [{ files: filtered }] };
  }
  const open = filtered.filter(function (file) {
    return !isViewed(file);
  });
  const done = filtered.filter(isViewed);
  return {
    filtered: filtered,
    groups: [
      {
        key: "viewed",
        title: "Viewed",
        count: done.length,
        collapsed: !!collapsed.viewed,
        files: collapsed.viewed ? [] : done,
      },
      {
        key: "open",
        title: "Not viewed",
        count: open.length,
        collapsed: !!collapsed.open,
        files: collapsed.open ? [] : open,
      },
    ],
  };
};

/** Rows for the sidebar virtual list from the grouped files. */
model.buildTreeRows = function (groups, view, closed) {
  const rows = [];
  const closedMap = closed || {};
  for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
    const group = groups[groupIndex];
    if (group.title) {
      rows.push({
        kind: "section",
        key: `section:${group.key}`,
        group: group,
      });
    }
    if (view === "flat") {
      for (let index = 0; index < group.files.length; index++) {
        const file = group.files[index];
        rows.push({
          kind: "file",
          key: `file:${group.key || ""}:${file.path}`,
          file: file,
          depth: 0,
          group: group,
        });
      }
      continue;
    }
    const roots = model.buildTree(group.files);
    const prefix = group.key || "all";
    const stack = [];
    for (let index = roots.length - 1; index >= 0; index--) {
      stack.push({ node: roots[index], depth: 0 });
    }
    while (stack.length) {
      const item = stack.pop();
      const node = item.node;
      const folderKey = `${prefix}:folder:${node.path}`;
      const isClosed = node.kind === "folder" && closedMap[folderKey] === true;
      rows.push({
        kind: node.kind,
        key: `${prefix}:${node.kind}:${node.path}`,
        node: node,
        file: node.kind === "file" ? node.file : undefined,
        depth: item.depth,
        closed: isClosed,
        group: group,
      });
      if (node.kind === "folder" && !isClosed) {
        for (let index = node.children.length - 1; index >= 0; index--) {
          stack.push({ node: node.children[index], depth: item.depth + 1 });
        }
      }
    }
  }
  return rows;
};

// --- Comment anchors --------------------------------------------------------------------------

model.hunkRange = function (hunk, side) {
  const start = side === "additions" ? hunk.newStart : hunk.oldStart;
  const count = side === "additions" ? hunk.newCount : hunk.oldCount;
  return count > 0 ? { start: start, end: start + count - 1 } : null;
};

model.anchorAt = function (hunk, edge, preferred) {
  const sides = [preferred, preferred === "additions" ? "deletions" : "additions"];
  for (let index = 0; index < sides.length; index++) {
    const range = model.hunkRange(hunk, sides[index]);
    if (!range) {
      continue;
    }
    return {
      side: sides[index],
      line: edge === "start" ? range.start : range.end,
    };
  }
  return null;
};

/** A line outside every hunk gets a fallback anchor at the nearest hunk edge. */
model.detachedAnchor = function (hunks, thread) {
  if (!hunks || !hunks.length) {
    return null;
  }
  const ranges = [];
  for (let index = 0; index < hunks.length; index++) {
    const range = model.hunkRange(hunks[index], thread.side);
    if (range) {
      ranges.push({ start: range.start, end: range.end, hunk: hunks[index] });
    }
  }
  for (let index = 0; index < ranges.length; index++) {
    if (thread.line >= ranges[index].start && thread.line <= ranges[index].end) {
      return null;
    }
  }
  const bounds = [];
  for (let index = 0; index < hunks.length; index++) {
    const range =
      model.hunkRange(hunks[index], "additions") || model.hunkRange(hunks[index], "deletions");
    if (range) {
      bounds.push({ start: range.start, end: range.end });
    }
  }
  if (!bounds.length) {
    return null;
  }
  const first = Math.min.apply(
    null,
    bounds.map(function (range) {
      return range.start;
    })
  );
  const last = Math.max.apply(
    null,
    bounds.map(function (range) {
      return range.end;
    })
  );
  if (thread.line <= first) {
    return model.anchorAt(hunks[0], "start", thread.side);
  }
  if (thread.line >= last) {
    return model.anchorAt(hunks[hunks.length - 1], "end", thread.side);
  }
  let previous = null;
  let next = null;
  for (let index = 0; index < ranges.length; index++) {
    const range = ranges[index];
    if (range.end < thread.line && (!previous || range.end > previous.end)) {
      previous = range;
    }
    if (range.start > thread.line && (!next || range.start < next.start)) {
      next = range;
    }
  }
  if (previous && next) {
    return thread.line - previous.end <= next.start - thread.line
      ? model.anchorAt(previous.hunk, "end", thread.side)
      : model.anchorAt(next.hunk, "start", thread.side);
  }
  if (previous) {
    return model.anchorAt(previous.hunk, "end", thread.side);
  }
  if (next) {
    return model.anchorAt(next.hunk, "start", thread.side);
  }
  return model.anchorAt(hunks[0], "start", thread.side);
};

/** Which files the diff stream should show, in stream order. */
model.streamFiles = function (opts) {
  const snapshot = opts.snapshot;
  const files = snapshot ? snapshot.files : [];
  const settings = opts.settings || DEFAULT_SETTINGS;
  if (!opts.commentsView) {
    return { files: model.orderFiles(files, settings.treeView), orphans: [] };
  }
  const states = model.commentStates(opts.threads);
  const unresolved = [];
  const resolved = [];
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    const state = states.get(file.path);
    if (!state) {
      continue;
    }
    if (state.unresolved > 0) {
      unresolved.push(file);
    } else {
      resolved.push(file);
    }
  }
  const all = model.commentFiles(files, opts.threads, states);
  const orphans = all.filter(function (file) {
    return file.missing === true;
  });
  const orderedUnresolved = model.orderFiles(unresolved, settings.treeView);
  const orderedResolved = model.orderFiles(resolved, settings.treeView);
  const orphanUnresolved = [];
  const orphanResolved = [];
  for (let index = 0; index < orphans.length; index++) {
    const file = orphans[index];
    const state = states.get(file.path);
    if (state && state.unresolved > 0) {
      orphanUnresolved.push(file);
    } else {
      orphanResolved.push(file);
    }
  }
  return {
    files: orderedUnresolved.concat(orphanUnresolved, orderedResolved, orphanResolved),
    orphans: orphans,
  };
};

model.isCollapsed = function (file, state) {
  if (Object.prototype.hasOwnProperty.call(state.collapsedFiles, file.path)) {
    return state.collapsedFiles[file.path] === true;
  }
  if (state.mode === "comments") {
    return false;
  }
  return state.viewed[file.path] === file.viewedKey;
};

model.getParsed = function (state, file) {
  if (!file.patch) {
    return [];
  }
  if (!state.parsed) {
    state.parsed = new Map();
  }
  const cacheKey = `${state.parseToken || ""}\u0000${file.path}`;
  let entry = state.parsed.get(cacheKey);
  if (entry && entry.patchLength === file.patch.length && entry.viewedKey === file.viewedKey) {
    return entry.hunks;
  }
  const hunks = model.parsePatch(file.patch);
  state.parsed.set(cacheKey, { patchLength: file.patch.length, viewedKey: file.viewedKey, hunks: hunks });
  if (state.parsed.size > 900) {
    const oldest = state.parsed.keys().next().value;
    if (oldest !== undefined) {
      state.parsed.delete(oldest);
    }
  }
  return hunks;
};

/**
 * Flat row list for the diff stream virtual list.
 * Row kinds: header, separator, line, thread, detached-label.
 */
model.buildStreamRows = function (state) {
  const snapshot = state.snapshot;
  if (!snapshot) {
    return { rows: [], indexByPath: {}, lineCount: 0 };
  }
  const commentsView = state.mode === "comments";
  const threadsByFile = model.threadsByFile(state.threads);
  const selection = model.streamFiles({
    snapshot: snapshot,
    threads: state.threads,
    settings: state.settings,
    commentsView: commentsView,
  });
  const rows = [];
  const indexByPath = {};

  for (let fileIndex = 0; fileIndex < selection.files.length; fileIndex++) {
    const file = selection.files[fileIndex];
    const fileThreads = threadsByFile.get(file.path) || [];
    const collapsed = model.isCollapsed(file, state);
    const openCount = fileThreads.filter(function (thread) {
      return thread.status === "open";
    }).length;
    indexByPath[file.path] = rows.length;
    rows.push({
      kind: "header",
      key: `h:${file.path}`,
      file: file,
      collapsed: collapsed,
      viewed: state.viewed[file.path] === file.viewedKey,
      threads: fileThreads,
      openCount: openCount,
      commentsView: commentsView,
      missing: file.missing === true,
      orphanPanel: false,
    });
    if (collapsed) {
      continue;
    }

    const hunks = file.missing ? [] : model.getParsed(state, file);
    if (!hunks.length) {
      if (fileThreads.length) {
        rows.push({
          kind: "detached-label",
          key: `d:${file.path}:head`,
          file: file,
          line: 0,
          missing: true,
        });
        for (let index = 0; index < fileThreads.length; index++) {
          rows.push({
            kind: "thread",
            key: `t:${fileThreads[index].id}`,
            thread: fileThreads[index],
            file: file,
            detached: true,
          });
        }
      }
      continue;
    }

    // Exact annotations (thread line inside a hunk) and detached groups (pinned to an edge).
    const exact = new Map();
    const detached = new Map();
    const placed = [];
    for (let index = 0; index < fileThreads.length; index++) {
      const thread = fileThreads[index];
      const anchor = model.detachedAnchor(hunks, thread);
      if (anchor) {
        const key = `${anchor.side}:${anchor.line}`;
        let list = detached.get(key);
        if (!list) {
          list = [];
          detached.set(key, list);
        }
        list.push(thread);
      } else {
        const key = `${thread.side}:${thread.line}`;
        let list = exact.get(key);
        if (!list) {
          list = [];
          exact.set(key, list);
        }
        list.push(thread);
      }
    }

    function emit(thread, isDetached) {
      placed.push(thread.id);
      rows.push({
        kind: "thread",
        key: `t:${thread.id}`,
        thread: thread,
        file: file,
        detached: isDetached,
      });
    }

    let lineIdx = 0;
    const emittedLabels = {};
    for (let hunkIndex = 0; hunkIndex < hunks.length; hunkIndex++) {
      const hunk = hunks[hunkIndex];
      if (hunkIndex === 0) {
        const skipped = hunk.newStart - 1;
        if (skipped > 0) {
          rows.push({
            kind: "separator",
            key: `s:${file.path}:${hunkIndex}:lead`,
            count: skipped,
          });
        }
      } else {
        const previous = hunks[hunkIndex - 1];
        const skipped = hunk.newStart - (previous.newStart + previous.newCount);
        if (skipped > 0) {
          rows.push({
            kind: "separator",
            key: `s:${file.path}:${hunkIndex}:gap`,
            count: skipped,
          });
        }
      }

      for (let rowIndex = 0; rowIndex < hunk.rows.length; rowIndex++) {
        const source = hunk.rows[rowIndex];
        const currentLine = lineIdx;
        lineIdx++;
        rows.push({
          kind: "line",
          key: `l:${file.path}:${currentLine}`,
          file: file,
          lineIdx: currentLine,
          hunkIndex: hunkIndex,
          rowIndex: rowIndex,
          diffKind: source.kind,
          oldLine: source.oldLine,
          newLine: source.newLine,
          text: source.text,
        });

        const keys = [];
        if (source.newLine > 0) {
          keys.push(`additions:${source.newLine}`);
        }
        if (source.oldLine > 0) {
          keys.push(`deletions:${source.oldLine}`);
        }
        for (let k = 0; k < keys.length; k++) {
          const key = keys[k];
          const list = exact.get(key);
          if (list) {
            for (let index = 0; index < list.length; index++) {
              emit(list[index], false);
            }
            exact.delete(key);
          }
          const group = detached.get(key);
          if (group && !emittedLabels[key]) {
            emittedLabels[key] = true;
            detached.delete(key);
            rows.push({
              kind: "detached-label",
              key: `d:${file.path}:${key}`,
              file: file,
              line: pointLine(key),
              missing: false,
            });
            for (let index = 0; index < group.length; index++) {
              emit(group[index], true);
            }
          }
        }
      }
    }

    // Anything the hunk walk did not place (line numbers that no row carries) is still shown.
    const pending = [];
    exact.forEach(function (list) {
      for (let index = 0; index < list.length; index++) {
        pending.push(list[index]);
      }
    });
    detached.forEach(function (list) {
      for (let index = 0; index < list.length; index++) {
        pending.push(list[index]);
      }
    });
    if (pending.length) {
      rows.push({
        kind: "detached-label",
        key: `d:${file.path}:tail`,
        file: file,
        line: 0,
        missing: false,
      });
      for (let index = 0; index < pending.length; index++) {
        emit(pending[index], true);
      }
    }
  }

  return { rows: rows, indexByPath: indexByPath, lineCount: rows.length };
};

function pointLine(key) {
  const index = key.lastIndexOf(":");
  return index === -1 ? 0 : Number(key.slice(index + 1)) || 0;
}

model.stats = function (state) {
  const commentsView = state.mode === "comments";
  const snapshot = state.snapshot;
  const files = snapshot ? snapshot.files : [];
  const displayFiles = commentsView
    ? model.commentFiles(files, state.threads)
    : files;
  let additions = 0;
  let deletions = 0;
  let viewed = 0;
  let unresolvedFiles = 0;
  let resolvedFiles = 0;
  const states = model.commentStates(state.threads);
  for (let index = 0; index < displayFiles.length; index++) {
    const file = displayFiles[index];
    additions += file.additions || 0;
    deletions += file.deletions || 0;
    if (state.viewed[file.path] === file.viewedKey) {
      viewed++;
    }
    const comment = states.get(file.path);
    if (comment) {
      if (comment.unresolved > 0) {
        unresolvedFiles++;
      } else {
        resolvedFiles++;
      }
    }
  }
  let open = 0;
  let resolved = 0;
  for (let index = 0; index < state.threads.length; index++) {
    const thread = state.threads[index];
    if (thread.status === "resolved") {
      resolved++;
    } else if (thread.status === "open") {
      open++;
    }
  }
  return {
    files: displayFiles.length,
    additions: additions,
    deletions: deletions,
    viewed: viewed,
    open: open,
    resolved: resolved,
    unresolvedFiles: unresolvedFiles,
    resolvedFiles: resolvedFiles,
  };
};

model.filterFiles = function (files, query) {
  const value = (query || "").trim().toLowerCase();
  if (!value) {
    return files;
  }
  return files.filter(function (file) {
    return file.path.toLowerCase().indexOf(value) !== -1;
  });
};

model.formatTime = function (timestamp) {
  if (!timestamp) {
    return "";
  }
  const date = new Date(timestamp);
  const hours = date.getHours();
  const minutes = date.getMinutes();
  return `${hours < 10 ? "0" : ""}${hours}:${minutes < 10 ? "0" : ""}${minutes}`;
};

model.authorLabel = function (author) {
  if (author === "agent") {
    return "Agent";
  }
  if (author === "system") {
    return "System";
  }
  return "You";
};

model.authorInitial = function (author) {
  if (author === "agent") {
    return "A";
  }
  if (author === "system") {
    return "S";
  }
  return "Y";
};

module.exports = model;
