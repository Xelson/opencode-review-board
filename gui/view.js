// Rendering for the native Review board panel. Every function receives a `scope` built by
// `panel.js`: { env, view, state, props, dark, actions, ui, model, ensureTokens }.

const model = require("./model");

const view = {};

/**
 * @typedef {Object} Scope
 * @property {typeof import("@opencode/ui")} ui
 * @property {any} env
 * @property {any} view
 * @property {any} state
 * @property {any} props
 * @property {boolean} dark
 * @property {any} actions
 * @property {any} model
 * @property {(file: any, dark: boolean) => void} ensureTokens
 * @property {boolean} [sidebarOpen]
 * @property {boolean} [fullscreen]
 * @property {string} [keyPrefix]
 * @property {number} [streamWidth]
 * @property {string} [surfaceKey]
 * @property {any} [editorSet]
 */


const DENSITY = {
  compact: { height: 22, indent: 10, font: 10 },
  default: { height: 26, indent: 14, font: 11 },
  relaxed: { height: 30, indent: 18, font: 12 },
};

const STATUS_LETTER = { added: "A", deleted: "D", renamed: "R", modified: "M" };
const STATUS_COLOR = {
  added: "status-success",
  deleted: "status-danger",
  renamed: "text-interactive",
  modified: "status-warning",
};

function addFill(ui, dark) {
  return ui.hex(dark ? "#1a7f3726" : "#1a7f371f");
}

function delFill(ui, dark) {
  return ui.hex(dark ? "#f8514926" : "#cf222e14");
}

function textStyle(base, extra) {
  return Object.assign({}, base, extra || {});
}

// --- Sidebar ----------------------------------------------------------------------------------

/** @param {Scope} scope */
view.sidebar = function (scope) {
  const ui = scope.ui;
  const state = scope.state;
  const actions = scope.actions;
  const env = scope.env;
  const snapshot = state.snapshot;
  const commentsView = state.mode === "comments";
  const viewKey = model.viewKey(state.mode, snapshot && snapshot.id);
  const files = !snapshot
    ? []
    : commentsView
      ? model.commentFiles(snapshot.files || [], state.threads)
      : snapshot.files || [];

  let collapsedGroups = {};
  if (viewKey) {
    collapsedGroups = state.groupsCache[viewKey];
    if (!collapsedGroups) {
      const stored = env.prefs.read().groups[viewKey];
      collapsedGroups = stored && typeof stored === "object" ? stored : {};
      state.groupsCache[viewKey] = collapsedGroups;
    }
  }
  const searchEditor = (scope.editorSet && scope.editorSet.search) || state.searchEditor;
  const query = ((searchEditor && searchEditor.Text()) || "").trim();
  state.query = query;
  const built = model.treeGroups({
    files: files,
    threads: state.threads,
    viewed: state.viewed,
    settings: state.settings,
    commentsView: commentsView,
    collapsed: collapsedGroups,
    query: query,
    groupViewed: state.settings.groupViewed,
  });
  const closed = viewKey ? state.closedByView[viewKey] || {} : {};
  const rows = model.buildTreeRows(built.groups, state.settings.treeView, closed);
  const metrics = DENSITY[state.settings.treeDensity] || DENSITY.compact;
  const stats = model.stats(state);

  const headParts = [];
  headParts.push(
    ui.text("Files", {
      key: "title",
      size: 11,
      weight: "semibold",
      color: "text-weak",
      grow: 1,
      minW: 0,
    })
  );
  if (query) {
    headParts.push(
      ui.text(`${built.filtered.length} / ${files.length}`, {
        key: "count",
        size: 10,
        color: "text-faint",
        tabular: true,
      })
    );
  }
  if (!commentsView) {
    if (state.settings.groupViewed && !query) {
      headParts.push(
        ui.iconButton({
          key: "eye",
          icon: collapsedGroups.viewed ? "outline-eye" : "outline-eye-slash",
          size: "small",
          variant: "ghost",
          label: collapsedGroups.viewed ? "Show viewed files" : "Hide viewed files",
          help: collapsedGroups.viewed ? "Show viewed files" : "Hide viewed files",
          onPress: function () {
            actions.toggleGroup("viewed");
          },
        })
      );
    }
    headParts.push(
      ui.iconButton({
        key: "all",
        icon: "check",
        size: "small",
        variant: "ghost",
        label: "Mark all files as viewed",
        help: "Mark all files as viewed",
        onPress: function () {
          actions.markAllViewed();
        },
      })
    );
    headParts.push(
      ui.iconButton({
        key: "none",
        icon: "circle-x",
        size: "small",
        variant: "ghost",
        label: "Clear all viewed marks",
        help: "Clear all viewed marks",
        onPress: function () {
          actions.unmarkAllViewed();
        },
      })
    );
  }

  const sections = [];
  sections.push(
    ui.row(
      { key: "side-head", w: "full", h: 40, px: 8, gap: 4, align: "center" },
      headParts
    )
  );
  sections.push(
    ui.col({ key: "side-search", w: "full", px: 6, pb: 4 }, [
      ui.field({
        key: "review-board-filter",
        editor: searchEditor,
        variant: "filter",
        placeholder: "Filter files…",
      }),
    ])
  );

  if (!commentsView) {
    const percent = files.length ? Math.round((stats.viewed / files.length) * 100) : 0;
    sections.push(
      ui.row(
        { key: "side-progress", w: "full", px: 10, pb: 6, gap: 8, align: "center" },
        [
          ui.box({ key: "track", grow: 1, h: 4, radius: 2, fill: "surface-3" }, [
            ui.box({
              key: "fill",
              w: `${Math.max(0, Math.min(100, percent))}%`,
              h: 4,
              radius: 2,
              fill: "accent",
            }),
          ]),
          ui.text(`${stats.viewed} / ${files.length}`, {
            key: "label",
            size: 10,
            color: "text-faint",
            tabular: true,
            shrink: false,
          }),
        ]
      )
    );
  }
  sections.push(ui.divider({ key: "side-div", color: "border-weak" }));

  const treeVersion = `${state.sideVer}:${state.settings.treeDensity}:${state.settings.treeView}`;
  const prefix = scope.keyPrefix || "review-board";
  const treeScrollKey = `${prefix}:tree`;
  sections.push(
    ui.virtualList({
      key: `${prefix}-tree`,
      w: "full",
      grow: 1,
      minH: 0,
      pr: 6,
      count: rows.length,
      estimatedRowHeight: metrics.height,
      version: treeVersion,
      rowKey: function (index) {
        return rows[index] ? rows[index].key : String(index);
      },
      renderRow: function (index) {
        return treeRow(scope, rows[index], metrics, commentsView);
      },
      onScroll: function (event) {
        if (event && typeof event.fy === "number") {
          actions.setScroll(treeScrollKey, {
            fy: event.fy,
            maxY: event.maxY || 0,
            scrolled: true,
            atTop: !(event.y > 0),
          });
        }
      },
      onVisibleRows: function (event) {
        if (!event) {
          return;
        }
        const first = event.first != null ? event.first : 0;
        const last = event.last != null ? event.last : first;
        actions.setScroll(treeScrollKey, {
          first: first,
          visible: Math.max(1, last - first),
          total: rows.length,
        });
      },
    })
  );

  return ui.col(
    { key: "sidebar", w: "full", h: "full", fill: "bg-weak", minW: 0 },
    sections
  );
};

/** @param {Scope} scope */
function treeRow(scope, row, metrics, commentsView) {
  const ui = scope.ui;
  const state = scope.state;
  const actions = scope.actions;
  if (!row) {
    return ui.box({ key: "empty-row", h: metrics.height });
  }
  if (row.kind === "section") {
    return ui.row(
      {
        key: row.key,
        w: "full",
        h: metrics.height,
        px: 6,
        gap: 6,
        align: "center",
        fill: "bg-weak",
        onPress: function () {
          actions.toggleGroup(row.group.key);
        },
      },
      [
        ui.icon(row.group.collapsed ? "chevron-right" : "chevron-down", {
          key: "caret",
          size: 12,
          color: "text-weak",
        }),
        ui.text(row.group.title, {
          key: "title",
          size: metrics.font,
          weight: "semibold",
          color: "text-weak",
          grow: 1,
          minW: 0,
          truncate: true,
        }),
        ui.text(String(row.group.count), {
          key: "count",
          size: metrics.font,
          color: "text-faint",
          tabular: true,
        }),
      ]
    );
  }

  const indent = 6 + row.depth * metrics.indent;
  if (row.kind === "folder") {
    const node = row.node;
    const files = node.files || [];
    let viewedCount = 0;
    for (let index = 0; index < files.length; index++) {
      if (state.viewed[files[index].path] === files[index].viewedKey) {
        viewedCount++;
      }
    }
    const checked = files.length > 0 && viewedCount === files.length;
    const indeterminate = viewedCount > 0 && !checked;
    const left = ui.row(
      {
        key: "main",
        grow: 1,
        minW: 0,
        h: metrics.height,
        pl: indent,
        gap: 4,
        align: "center",
        radius: 4,
        onPress: function () {
          actions.toggleFolder(row.key);
        },
      },
      [
        ui.icon(row.closed ? "chevron-right" : "chevron-down", {
          key: "caret",
          size: 12,
          color: "text-weak",
        }),
        ui.icon("folder", { key: "icon", size: 14, color: "text-weak" }),
        ui.text(node.name, {
          key: "name",
          size: metrics.font,
          color: "text-base",
          truncate: true,
          grow: 1,
          minW: 0,
        }),
      ]
    );
    const parts = [left];
    if (!commentsView) {
      parts.push(
        ui.checkbox({
          key: "check",
          text: "",
          checked: checked,
          indeterminate: indeterminate,
          onChange: function (event) {
            actions.setViewedMany(files, !!(event && event.checked === true));
          },
        })
      );
    }
    return ui.row(
      { key: row.key, w: "full", h: metrics.height, pr: 8, gap: 6, align: "center" },
      parts
    );
  }

  // File row.
  const file = row.file;
  const selected = file.path === state.selected;
  const viewed = state.viewed[file.path] === file.viewedKey;
  const missing = file.patch === "";
  const mainParts = [
    ui.box({ key: "spacer", w: 12, h: 12, shrink: false }),
    ui.icon("file:" + row.node.name, { key: "icon", size: 14, color: "text-weak" }),
    ui.text(row.node.name, {
      key: "name",
      size: metrics.font,
      weight: selected ? "medium" : "regular",
      color: selected ? "text-strong" : "text-base",
      truncate: true,
      grow: 1,
      minW: 0,
    }),
  ];
  if (!missing) {
    mainParts.push(
      ui.text(STATUS_LETTER[file.status] || "M", {
        key: "status",
        size: 10,
        weight: "semibold",
        color: STATUS_COLOR[file.status] || "text-weak",
        shrink: false,
      })
    );
    mainParts.push(
      ui.text(`+${file.additions}`, {
        key: "add",
        size: 10,
        mono: true,
        color: "status-success",
        shrink: false,
      })
    );
    mainParts.push(
      ui.text(`-${file.deletions}`, {
        key: "del",
        size: 10,
        mono: true,
        color: "status-danger",
        shrink: false,
      })
    );
  } else {
    mainParts.push(
      ui.text("not in diff", {
        key: "missing",
        size: 10,
        color: "text-faint",
        shrink: false,
      })
    );
  }
  const left = ui.row(
    {
      key: "main",
      grow: 1,
      minW: 0,
      h: metrics.height,
      pl: indent,
      gap: 4,
      align: "center",
      radius: 4,
      fill: selected ? "surface-selected" : undefined,
      hover: selected ? undefined : "surface-hover",
      hoverTransition: 0,
      onPress: function () {
        actions.select(file.path);
      },
    },
    mainParts
  );
  const parts = [left];
  if (!commentsView) {
    parts.push(
      ui.checkbox({
        key: "check",
        text: "",
        checked: viewed,
        onChange: function (event) {
          actions.toggleViewed(file, !!(event && event.checked === true));
        },
      })
    );
  }
  return ui.row(
    { key: row.key, w: "full", h: metrics.height, pr: 8, gap: 6, align: "center" },
    parts
  );
}

// --- Main area --------------------------------------------------------------------------------

/** @param {Scope} scope */
view.main = function (scope) {
  const ui = scope.ui;
  const state = scope.state;
  const actions = scope.actions;
  const commentsView = state.mode === "comments";
  const snapshot = state.snapshot;

  const loading = state.phase === "loading" || state.phase === "idle";
  const failed = state.phase === "error";
  const body = [];

  if (failed) {
    body.push(errorState(scope));
  } else if (loading || !snapshot) {
    body.push(loadingState(scope));
  } else {
    let cached = state.rowsCache;
    if (!cached || cached.mainVer !== state.mainVer || cached.treeView !== state.settings.treeView) {
      const built = model.buildStreamRows(state);
      const threadRows = [];
      for (let index = 0; index < built.rows.length; index++) {
        const row = built.rows[index];
        if (row.kind === "thread" && row.thread.status === "open") {
          threadRows.push({ index: index, threadId: row.thread.id });
        }
      }
      cached = {
        mainVer: state.mainVer,
        treeView: state.settings.treeView,
        rows: built.rows,
        indexByPath: built.indexByPath,
        threadRows: threadRows,
      };
      state.rowsCache = cached;
    }
    const stream = cached;
    const rows = stream.rows;
    state.rowIndexByPath = stream.indexByPath;
    if (state.initialScroll) {
      state.initialScroll = false;
      const initial = stream.indexByPath[state.selected];
      if (initial != null) {
        state.scrollTarget = initial;
      }
    }
    if (!rows.length) {
      body.push(
        ui.col(
          {
            key: "empty",
            w: "full",
            grow: 1,
            align: "center",
            justify: "center",
            gap: 8,
          },
          [
            ui.icon("comment", { key: "i", size: 20, color: "text-weak" }),
            ui.text(commentsView ? "No comments in this review yet." : "No changes in this mode.", {
              key: "t",
              size: 12,
              color: "text-weak",
            }),
          ]
        )
      );
    } else {
      const streamVersion = `${state.mainVer}:${state.settings.wrap ? 1 : 0}`;
      const rowVersions = new Array(rows.length);
      const replyEditors =
        (scope.editorSet && scope.editorSet.replyEditors) || state.replyEditors || {};
      for (let index = 0; index < stream.threadRows.length; index++) {
        const entry = stream.threadRows[index];
        const editor = replyEditors[entry.threadId];
        rowVersions[entry.index] = editor ? editor.Version() : 0;
      }
      const prefix = scope.keyPrefix || "review-board";
      const streamScrollKey = `${prefix}:stream`;
      body.push(
        ui.virtualList({
          key: `${prefix}-stream`,
          w: "full",
          grow: 1,
          minH: 0,
          pr: 8,
          count: rows.length,
          estimatedRowHeight: 20,
          version: streamVersion,
          rowVersions: rowVersions,
          rowKey: function (index) {
            return rows[index] ? rows[index].key : String(index);
          },
          renderRow: function (index) {
            return streamRow(scope, rows[index]);
          },
          scrollToIndex:
            state.scrollTarget >= 0 && state.scrollTarget < rows.length
              ? state.scrollTarget
              : undefined,
          onScroll: function (event) {
            if (event && typeof event.fy === "number") {
              actions.setScroll(streamScrollKey, {
                fy: event.fy,
                maxY: event.maxY || 0,
                scrolled: true,
                atTop: !(event.y > 0),
              });
            }
          },
          onVisibleRows: function (event) {
            if (!event) {
              return;
            }
            if (event.first != null) {
              state.topRow = event.first;
            }
            const first = event.first != null ? event.first : 0;
            const last = event.last != null ? event.last : first;
            actions.setScroll(streamScrollKey, {
              first: first,
              visible: Math.max(1, last - first),
              total: rows.length,
            });
          },
        })
      );
    }
  }

  return ui.col(
    { key: "main-col", w: "full", h: "full", grow: 1, minW: 0, minH: 0, fill: "bg-base" },
    [ui.col({ key: "body", w: "full", grow: 1, minH: 0, minW: 0 }, body)]
  );
};

/** @param {Scope} scope */
function loadingState(scope) {
  const ui = scope.ui;
  return ui.col(
    { key: "loading", w: "full", grow: 1, align: "center", justify: "center", gap: 10 },
    [ui.loader({ key: "l", size: 20 }), ui.text("Loading changes…", { key: "t", size: 12, color: "text-weak" })]
  );
}

/** @param {Scope} scope */
function errorState(scope) {
  const ui = scope.ui;
  const state = scope.state;
  const actions = scope.actions;
  return ui.col(
    { key: "failed", w: "full", grow: 1, align: "center", justify: "center", gap: 10, px: 20 },
    [
      ui.text("Could not load changes", { key: "t", size: 13, weight: "medium", color: "text-strong" }),
      ui.text(state.error || "Request failed", { key: "e", size: 11, mono: true, color: "text-weak", wrap: true, maxLines: 6 }),
      ui.button({
        key: "retry",
        text: "Retry",
        size: "small",
        variant: "outline",
        onPress: function () {
          actions.reload();
        },
      }),
    ]
  );
}

/** @param {Scope} scope */
function toolbar(scope) {
  const ui = scope.ui;
  const state = scope.state;
  const snapshot = state.snapshot;
  const actions = scope.actions;
  const width = scope.props.width || 800;
  const narrow = width < 720;
  const showMeta = width >= 760;
  const showStats = width >= 660;
  const fullStats = width >= 900;
  const parts = [];

  parts.push(
    ui.iconButton({
      key: "sidebar-toggle",
      icon: "sidebar-active",
      size: "small",
      variant: "ghost",
      label: scope.sidebarOpen === false ? "Show file sidebar" : "Hide file sidebar",
      help: scope.sidebarOpen === false ? "Show file sidebar" : "Hide file sidebar",
      pressed: scope.sidebarOpen !== false,
      onPress: function () {
        actions.toggleSidebar();
      },
    })
  );

  parts.push(
    ui.select({
      key: "mode",
      label: "Diff mode",
      value: state.mode,
      options: [
        { value: "working", label: "Working tree" },
        { value: "branch", label: "Branch changes" },
        { value: "comments", label: "Commented files" },
      ],
      w: narrow ? 126 : 154,
      onChange: function (event) {
        if (event && event.value) {
          actions.changeMode(event.value);
        }
      },
    })
  );

  if (snapshot && state.mode !== "working" && snapshot.baseOptions && snapshot.baseOptions.length) {
    const defaultRef =
      snapshot.baseRef || (snapshot.baseOptions[0] && snapshot.baseOptions[0].ref) || "";
    const options = [{ value: "", label: `Default (${defaultRef})` }];
    let known = !state.base;
    for (let index = 0; index < snapshot.baseOptions.length; index++) {
      const option = snapshot.baseOptions[index];
      if (option.ref === state.base) {
        known = true;
      }
      options.push({
        value: option.ref,
        label: option.ref + (option.group === "default" ? " · default" : ""),
      });
    }
    if (!known) {
      options.push({ value: state.base, label: state.base });
    }
    parts.push(
      ui.select({
        key: "base",
        label: "Base branch",
        value: state.base || "",
        options: options,
        w: narrow ? 134 : 186,
        onChange: function (event) {
          actions.changeBase(event && event.value ? event.value : "");
        },
      })
    );
  }

  if (snapshot && showMeta) {
    if (state.mode === "working") {
      parts.push(ui.text("Uncommitted", { key: "meta", size: 10, color: "text-faint", shrink: false }));
    } else {
      const head = String(snapshot.head || "").slice(0, 8);
      parts.push(
        ui.text(`← ${head}${snapshot.dirty ? " *" : ""}`, {
          key: "meta",
          size: 10,
          mono: true,
          color: snapshot.dirty ? "text-interactive" : "text-faint",
          help: `${snapshot.base}..${snapshot.head}`,
          shrink: false,
        })
      );
    }
  }

  parts.push(ui.spacer({ key: "spacer" }));

  if (snapshot && snapshot.files && showStats) {
    const stats = model.stats(state);
    parts.push(
      ui.text(`${stats.files} files`, { key: "s-files", size: 11, color: "text-weak", shrink: false })
    );
    if (fullStats) {
      parts.push(
        ui.text(`+${stats.additions}`, {
          key: "s-add",
          size: 11,
          color: "status-success",
          tabular: true,
          shrink: false,
        })
      );
      parts.push(
        ui.text(`-${stats.deletions}`, {
          key: "s-del",
          size: 11,
          color: "status-danger",
          tabular: true,
          shrink: false,
        })
      );
      if (state.mode === "comments") {
        parts.push(
          ui.text(`${stats.unresolvedFiles} unresolved`, {
            key: "s-unres",
            size: 11,
            color: "text-weak",
            shrink: false,
          })
        );
        parts.push(
          ui.text(`${stats.resolvedFiles} resolved`, {
            key: "s-res",
            size: 11,
            color: "text-weak",
            shrink: false,
          })
        );
      } else {
        parts.push(
          ui.text(`${stats.viewed} viewed`, {
            key: "s-viewed",
            size: 11,
            color: "text-weak",
            shrink: false,
          })
        );
        if (stats.open) {
          parts.push(
            ui.text(`${stats.open} open`, {
              key: "s-open",
              size: 11,
              color: "text-weak",
              shrink: false,
            })
          );
        }
      }
    }
  }

  parts.push(
    ui.iconButton({
      key: "settings",
      icon: "settings-gear",
      size: "small",
      variant: "ghost",
      label: "Review settings",
      help: "Review settings",
      onPress: function () {
        actions.openSettings();
      },
    })
  );

  if (scope.fullscreen) {
    parts.push(
      ui.iconButton({
        key: "close-fullscreen",
        icon: "close",
        size: "small",
        variant: "ghost",
        label: "Close fullscreen review",
        help: "Close fullscreen review",
        onPress: function () {
          actions.closeFullscreen();
        },
      })
    );
  } else {
    parts.push(
      ui.iconButton({
        key: "fullscreen",
        icon: "outline-maximize",
        size: "small",
        variant: "ghost",
        label: "Open fullscreen review",
        help: "Open fullscreen review",
        onPress: function () {
          actions.openFullscreen();
        },
      })
    );
  }

  return ui.row(
    {
      key: "toolbar",
      w: "full",
      h: 48,
      px: 8,
      gap: narrow ? 6 : 8,
      align: "center",
      fill: "bg-base",
      clip: true,
    },
    parts
  );
}

function streamRow(scope, row) {
  if (!row) {
    return scope.ui.box({ key: "empty-stream-row", h: 1 });
  }
  if (row.kind === "header") {
    return fileHeader(scope, row);
  }
  if (row.kind === "separator") {
    return separatorRow(scope, row);
  }
  if (row.kind === "line") {
    return lineRow(scope, row);
  }
  if (row.kind === "thread") {
    return threadRow(scope, row);
  }
  if (row.kind === "detached-label") {
    return detachedLabelRow(scope, row);
  }
  return scope.ui.box({ key: row.key, h: 1 });
}

/** @param {Scope} scope */
function fileHeader(scope, row) {
  const ui = scope.ui;
  const state = scope.state;
  const actions = scope.actions;
  const file = row.file;
  const selected = file.path === state.selected;
  const parts = [];

  parts.push(
    ui.iconButton({
      key: "collapse",
      icon: row.collapsed ? "chevron-right" : "chevron-down",
      size: "small",
      variant: "ghost",
      label: row.collapsed ? "Expand file" : "Collapse file",
      help: row.collapsed ? "Expand file" : "Collapse file",
      onPress: function () {
        actions.toggleCollapsed(file.path);
      },
    })
  );
  if (!row.commentsView) {
    parts.push(
      ui.checkbox({
        key: "viewed",
        text: "",
        checked: row.viewed,
        onChange: function (event) {
          actions.toggleViewed(file, !!(event && event.checked === true));
        },
      })
    );
  }
  parts.push(
    ui.text(file.path, {
      key: "path",
      size: 12,
      weight: "medium",
      color: "text-strong",
      truncate: true,
      grow: 1,
      minW: 0,
    })
  );
  if (file.prevPath) {
    parts.push(
      ui.text(`← ${file.prevPath}`, {
        key: "prev",
        size: 11,
        color: "text-weak",
        truncate: true,
        maxW: 160,
        shrink: true,
      })
    );
  }
  if (row.commentsView) {
    const unresolved = row.threads.some(function (thread) {
      return thread.status !== "resolved";
    });
    parts.push(
      ui.text(unresolved ? "UNRESOLVED" : "RESOLVED", {
        key: "group",
        size: 9,
        weight: "bold",
        color: unresolved ? "text-interactive" : "text-faint",
        tracking: 0.04,
        shrink: false,
      })
    );
  }
  if (row.missing) {
    parts.push(ui.text("not in diff", { key: "missing", size: 10, color: "text-faint", shrink: false }));
  }
  parts.push(
    ui.text(`+${file.additions}`, {
      key: "add",
      size: 11,
      mono: true,
      color: "status-success",
      shrink: false,
    })
  );
  parts.push(
    ui.text(`-${file.deletions}`, {
      key: "del",
      size: 11,
      mono: true,
      color: "status-danger",
      shrink: false,
    })
  );
  if (row.openCount) {
    parts.push(
      ui.text(`${row.openCount} open`, {
        key: "open",
        size: 11,
        color: "text-faint",
        shrink: false,
      })
    );
  }

  const dark = scope.dark;
  const bar = ui.row(
    {
      key: "bar",
      w: "full",
      h: 30,
      px: 8,
      gap: 8,
      align: "center",
      fill: selected
        ? ui.hex(dark ? "#343b4d" : "#d2dcef")
        : ui.hex(dark ? "#26262b" : "#e2e2e8"),
      border: ui.hex(dark ? "#3c3c45" : "#c8c8d0"),
      borderWidth: 1,
      radius: 4,
      onPress: function () {
        actions.select(file.path);
      },
    },
    parts
  );
  return ui.col({ key: row.key, w: "full", shrink: false }, [
    bar,
    ui.divider({ key: "div", color: "border-weak" }),
  ]);
}

/** @param {Scope} scope */
/** @param {Scope} scope */
function separatorRow(scope, row) {
  const ui = scope.ui;
  const dark = scope.dark;
  const hatch = ui.hex(dark ? "#ffffff0c" : "#0000000a");
  const step = 8;
  const width = scope.streamWidth || scope.props.width || 1600;
  const columns = Math.max(1, Math.ceil(width / step) + 2);
  const pixelRows = 3;
  const pixelHeight = 24 / pixelRows;
  const gridRows = [];
  for (let r = 0; r < pixelRows; r++) {
    const offset = r % 2;
    const cells = [];
    for (let c = offset; c < columns; c += 2) {
      cells.push(
        ui.box({
          key: `p${c}`,
          w: step,
          h: pixelHeight,
          shrink: false,
          fill: hatch,
        })
      );
    }
    gridRows.push(
      ui.row(
        {
          key: `r${r}`,
          w: "full",
          h: pixelHeight,
          gap: step,
          pl: offset ? step : 0,
          align: "stretch",
          shrink: false,
          clip: true,
        },
        cells
      )
    );
  }
  return ui.box({ key: row.key, w: "full", h: 24, clip: true }, [
    ui.col(
      {
        key: "grid",
        pin: { left: 0, top: 0, right: 0, bottom: 0 },
        w: "full",
        h: 24,
        minW: 0,
        gap: 0,
        clip: true,
      },
      gridRows
    ),
    ui.row(
      {
        key: "label",
        pin: { left: 0, top: 0, right: 0, bottom: 0 },
        w: "full",
        h: 24,
        justify: "center",
        align: "center",
      },
      [
        ui.text(`${row.count} unmodified ${row.count === 1 ? "line" : "lines"}`, {
          key: "t",
          size: 10,
          color: "text-faint",
        }),
      ]
    ),
  ]);
}

/** @param {Scope} scope */
function detachedLabelRow(scope, row) {
  const ui = scope.ui;
  return ui.row(
    { key: row.key, w: "full", h: 24, pl: 58, align: "center" },
    [
      ui.text("Not in the current diff", {
        key: "t",
        size: 10,
        color: "text-faint",
      }),
    ]
  );
}

/** @param {Scope} scope */
function lineRow(scope, row) {
  const ui = scope.ui;
  const state = scope.state;
  const actions = scope.actions;
  const file = row.file;
  const dark = scope.dark;
  const theme = dark ? "dark" : "light";
  const key = model.tokenKey(state, file, theme);
  let entry = state.tokens.get(key);
  if (!entry) {
    scope.ensureTokens(file, dark);
    entry = null;
  }
  const lineTokens = entry && entry.lines ? entry.lines[row.lineIdx] : null;
  const kind = row.diffKind;
  const fill = kind === "add" ? addFill(ui, dark) : kind === "del" ? delFill(ui, dark) : undefined;

  const numBase = {
    size: 11,
    mono: true,
    tabular: true,
    color: "text-faint",
    textAlign: "end",
    w: 34,
    lineHeight: 20,
    shrink: false,
  };
  const gutter = ui.row(
    {
      key: "gutter",
      w: 82,
      shrink: false,
      align: "center",
      cursor: "pointer",
      role: "button",
      label: "Comment on line " + (row.newLine || row.oldLine),
      help: "Leave a comment",
      hover: "surface-hover",
      hoverTransition: 0,
      onPress: function () {
        if (row.newLine > 0) {
          actions.startComment(file, row.newLine, "additions", row.text, scope.surfaceKey);
        } else {
          actions.startComment(file, row.oldLine, "deletions", row.text, scope.surfaceKey);
        }
      },
    },
    [
      ui.text(row.oldLine > 0 ? String(row.oldLine) : "", textStyle(numBase, { key: "old" })),
      ui.text(row.newLine > 0 ? String(row.newLine) : "", textStyle(numBase, { key: "new" })),
      ui.text(kind === "add" ? "+" : kind === "del" ? "-" : " ", {
        key: "sign",
        size: 12,
        mono: true,
        lineHeight: 20,
        w: 14,
        textAlign: "center",
        shrink: false,
        color: kind === "add" ? "status-success" : kind === "del" ? "status-danger" : "text-faint",
      }),
    ]
  );

  let content;
  if (lineTokens && lineTokens.length) {
    const items = [];
    for (let index = 0; index < lineTokens.length; index++) {
      const token = lineTokens[index];
      items.push({
        text: token[0],
        color: token[1],
        mono: true,
        italic: (token[2] & 1) === 1,
        bold: (token[2] & 2) === 2,
      });
    }
    content = ui.rich(items, {
      key: "code",
      grow: 1,
      minW: 0,
      mono: true,
      size: 12,
      lineHeight: 20,
      wrap: state.settings.wrap,
      noWrap: !state.settings.wrap,
      selectable: true,
    });
  } else {
    content = ui.text(row.text === "" ? " " : row.text, {
      key: "code",
      grow: 1,
      minW: 0,
      mono: true,
      size: 12,
      lineHeight: 20,
      color: "text-base",
      wrap: state.settings.wrap,
      noWrap: !state.settings.wrap,
      selectable: true,
    });
  }

  return ui.row(
    {
      key: row.key,
      w: "full",
      minH: 20,
      h: state.settings.wrap ? undefined : 20,
      gap: 6,
      align: "center",
      fill: fill,
      clip: true,
      shrink: false,
    },
    [gutter, content]
  );
}

/** @param {Scope} scope */
function threadRow(scope, row) {
  const ui = scope.ui;
  const actions = scope.actions;
  const thread = row.thread;
  const open = thread.status === "open";
  const title =
    thread.status === "resolved" ? "Resolved" : thread.status === "stale" ? "Needs re-review" : "Comment";
  const resolvedBy =
    thread.resolvedBy === "agent" ? "by agent" : thread.resolvedBy === "user" ? "by you" : "";
  const head = [
    ui.text(title, { key: "title", size: 12, weight: "medium", color: "text-base", shrink: false }),
  ];
  if (resolvedBy) {
    head.push(ui.text(resolvedBy, { key: "by", size: 11, color: "text-weak", shrink: false }));
  }
  if (row.detached) {
    head.push(
      ui.text(`line ${thread.line}`, { key: "line", size: 10, mono: true, color: "text-faint", shrink: false })
    );
  }
  head.push(ui.spacer({ key: "spacer" }));
  if (open) {
    head.push(
      ui.button({
        key: "resolve",
        text: "Resolve",
        size: "small",
        variant: "ghost",
        onPress: function () {
          actions.resolve(thread.id);
        },
      })
    );
  } else {
    head.push(
      ui.button({
        key: "reopen",
        text: "Reopen",
        size: "small",
        variant: "ghost",
        onPress: function () {
          actions.reopen(thread.id);
        },
      })
    );
  }
  head.push(
    ui.iconButton({
      key: "delete",
      icon: "outline-trash",
      size: "small",
      variant: "ghost",
      color: "status-danger",
      label: "Delete this comment",
      help: "Delete this comment",
      onPress: function () {
        actions.deleteThread(thread.id);
      },
    })
  );

  const card = [ui.row({ key: "head", w: "full", px: 10, py: 6, gap: 8, align: "center" }, head)];
  const messages = thread.messages || [];
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    card.push(ui.divider({ key: `div-${index}`, color: "border-weak" }));
    if (message.author === "system") {
      card.push(
        ui.box({ key: `msg-${index}`, w: "full", px: 10, py: 6 }, [
          ui.text(message.text || "", { size: 11, color: "text-weak", wrap: true }),
        ])
      );
    } else {
      const agent = message.author === "agent";
      card.push(
        ui.col({ key: `msg-${index}`, w: "full", px: 10, py: 7, gap: 4 }, [
          ui.row({ key: "meta", w: "full", gap: 6, align: "center" }, [
            ui.box(
              {
                key: "avatar",
                w: 18,
                h: 18,
                radius: 9,
                fill: agent ? "surface-3" : "accent",
                align: "center",
                justify: "center",
                shrink: false,
              },
              [
                ui.text(model.authorInitial(message.author), {
                  key: "initial",
                  size: 9,
                  weight: "bold",
                  color: agent ? "text-base" : "text-on-accent",
                }),
              ]
            ),
            ui.text(model.authorLabel(message.author), {
              key: "author",
              size: 11,
              color: "text-weak",
              shrink: false,
            }),
            ui.text(model.formatTime(message.createdAt), {
              key: "time",
              size: 10,
              color: "text-faint",
              tabular: true,
              shrink: false,
            }),
          ]),
          ui.markdown({
            key: "md",
            source: message.text || "",
            size: 12,
            lineHeight: 18,
            w: "full",
            selectable: true,
          }),
        ])
      );
    }
  }

  if (open) {
    const editor = actions.replyEditor(thread.id, scope.surfaceKey);
    card.push(ui.divider({ key: "div-reply", color: "border-weak" }));
    card.push(
      ui.row({ key: "reply", w: "full", px: 10, py: 8, gap: 6, align: "end" }, [
        ui.field({
          key: "field",
          editor: editor,
          multiline: true,
          placeholder: "Reply or ask the agent…",
          grow: 1,
          minW: 0,
          minH: 40,
        }),
        ui.button({
          key: "send",
          text: "Reply",
          size: "small",
          variant: "outline",
          onPress: function () {
            actions.reply(thread.id, scope.surfaceKey);
          },
        }),
      ])
    );
  }

  return ui.col({ key: row.key, w: "full", pl: 54, pr: 8, py: 4, shrink: false }, [
    ui.col(
      {
        key: "card",
        w: "full",
        fill: "surface-1",
        border: thread.status === "stale" ? "status-warning" : "border-base",
        borderWidth: 1,
        radius: 6,
        gap: 0,
        clip: true,
        opacity: thread.status === "resolved" ? 0.78 : 1,
      },
      card
    ),
  ]);
}

/** @param {Scope} scope */
function composer(scope) {
  const ui = scope.ui;
  const state = scope.state;
  const actions = scope.actions;
  const draft = state.composer;
  return ui.col(
    {
      key: "composer",
      w: "full",
      px: 12,
      py: 8,
      gap: 6,
      fill: "surface-1",
      border: "border-base",
      borderWidth: 1,
      radius: 8,
    },
    [
      ui.row({ key: "meta", w: "full", gap: 8, align: "center" }, [
        ui.text(draft.kind === "reply" ? "Reply" : "New comment", {
          key: "title",
          size: 11,
          weight: "semibold",
          color: "text-weak",
          shrink: false,
        }),
        ui.text(`${draft.file}:${draft.line}`, {
          key: "path",
          size: 11,
          mono: true,
          color: "text-faint",
          truncate: true,
          grow: 1,
          minW: 0,
        }),
      ]),
      ui.field({
        key: "field",
        editor: (scope.editorSet && scope.editorSet.composer) || draft.editor,
        multiline: true,
        placeholder: "Leave a comment for the agent…",
        w: "full",
        minH: 48,
      }),
      ui.row({ key: "actions", w: "full", gap: 6, align: "center", justify: "end" }, [
        ui.button({
          key: "cancel",
          text: "Cancel",
          size: "small",
          variant: "ghost",
          onPress: function () {
            actions.cancelComment();
          },
        }),
        ui.button({
          key: "send",
          text: draft.kind === "reply" ? "Reply" : "Comment",
          size: "small",
          variant: "primary",
          onPress: function () {
            actions.submitComment();
          },
        }),
      ]),
    ]
  );
}

view.toolbar = toolbar;
view.composer = composer;

/** The file header pinned at the top of the diff stream for the first visible row's file. */
view.stickyHeader = function (scope) {
  const state = scope.state;
  const cached = state.rowsCache;
  if (!cached || !cached.rows || !cached.rows.length || state.phase !== "ready") {
    return null;
  }
  const prefix = scope.keyPrefix || "review-board";
  const info = state.scrollInfo[`${prefix}:stream`];
  const top = Math.max(0, Math.min(state.topRow || 0, cached.rows.length - 1));
  if (top === 0 && (!info || info.atTop !== false)) {
    return null;
  }
  const rows = cached.rows;
  let index = top;
  while (index > 0 && rows[index].kind !== "header") {
    index--;
  }
  const row = rows[index];
  if (!row || row.kind !== "header") {
    return null;
  }
  const ui = scope.ui;
  const stickyRow = Object.assign({}, row, { key: `sticky:${row.key}` });
  const version = `${row.key}:${state.selected || ""}:${row.viewed ? 1 : 0}:${row.collapsed ? 1 : 0}:${
    row.openCount || 0
  }:${scope.dark ? "d" : "l"}:${row.file.additions || 0}:${row.file.deletions || 0}`;
  return scope.view.Memo(`${prefix}-sticky-header-node`, version, function () {
    return ui.box(
      {
        key: `${prefix}-sticky-header`,
        pin: { left: 0, top: 0, right: 8 },
        w: "full",
        h: 31,
        clip: true,
      },
      [fileHeader(scope, stickyRow)]
    );
  });
};

/** Thin always-visible scrollbar overlay for one of the panel's virtual lists. */
view.scrollbar = function (scope, name) {
  const ui = scope.ui;
  const state = scope.state;
  const prefix = scope.keyPrefix || "review-board";
  const key = `${prefix}:${name}`;
  const info = state.scrollInfo[key];
  if (!info) {
    return ui.box({ key: `${prefix}-${name}-sb`, w: 0, h: 0 });
  }
  const total = info.total || 0;
  const visible = info.visible || 0;
  const overflowing = info.maxY > 0 || (total > 0 && visible > 0 && visible < total);
  if (!overflowing) {
    return ui.box({ key: `${prefix}-${name}-sb`, w: 0, h: 0 });
  }
  let fy = 0;
  if (info.scrolled) {
    fy = info.fy || 0;
  } else if (total > visible) {
    fy = (info.first || 0) / Math.max(1, total - visible);
  }
  fy = Math.max(0, Math.min(1, fy));
  const ratio = total > 0 && visible > 0 ? visible / total : 0.1;
  const thumb = Math.max(4, Math.min(100, ratio * 100));
  const dark = scope.dark;
  return ui.col(
    {
      key: `${prefix}-${name}-sb`,
      pin: { right: 1, top: 2, bottom: 2 },
      w: 8,
      gap: 0,
      align: "center",
      fill: ui.hex(dark ? "#ffffff12" : "#0000000d"),
      radius: 4,
    },
    [
      ui.spacer({ key: "top", grow: Math.max(0.0001, fy) }),
      ui.box({
        key: "thumb",
        w: 6,
        h: `${thumb.toFixed(2)}%`,
        minH: 18,
        radius: 3,
        shrink: false,
        fill: ui.hex(dark ? "#ffffff44" : "#00000036"),
      }),
      ui.spacer({ key: "bottom", grow: Math.max(0.0001, 1 - fy) }),
    ]
  );
};

module.exports = view;
