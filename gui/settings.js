// Settings page for the Review board plugin: the file-list, viewed-grouping and wrapping
// options, stored in the same review state the panel reads.

const model = require("./model");
const ui = require("@opencode/ui");

const settings = {};

settings.page = function (env) {
  const changed = env.ctx.CreateSignal();
  const local = { key: null, settings: null, loading: false, error: null, reviewID: null };

  function directory() {
    const session = env.Sessions.Routed();
    return session && session.directory ? session.directory : "";
  }

  function panelState() {
    const dir = directory();
    return dir && env.panel ? env.panel.findStateByRepo(env, dir) : null;
  }

  function call(method, input) {
    return env.Server.RpcAsync("review-board", method, input || {}, { directory: directory() }).then(
      function (res) {
        if (!res || !res.ok) {
          throw new Error((res && (res.error || res.text)) || "Review board request failed");
        }
        const json = res.json;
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
    );
  }

  function ensureLoaded() {
    const dir = directory();
    if (!dir) {
      return;
    }
    const state = panelState();
    if (state && state.snapshot) {
      local.key = dir;
      return;
    }
    if (local.key === dir && (local.loading || local.settings)) {
      return;
    }
    local.key = dir;
    local.loading = true;
    local.error = null;
    local.settings = null;
    local.reviewID = `${dir}:branch`;
    const reviewID = local.reviewID;
    task.spawn(async function () {
      try {
        const value = await call("state", { reviewID: reviewID });
        local.settings = model.normalizeSettings(value && value.settings);
      } catch (error) {
        local.error = error && error.message ? error.message : String(error);
      }
      local.loading = false;
      changed.Fire();
    });
  }

  function update(patch) {
    const state = panelState();
    if (state && state.snapshot) {
      env.panel.updateSettings(env, state, patch);
      changed.Fire();
      return;
    }
    if (!local.settings || !local.reviewID) {
      return;
    }
    local.settings = model.normalizeSettings(Object.assign({}, local.settings, patch));
    changed.Fire();
    call("settingsSet", { reviewID: local.reviewID, settings: local.settings }).catch(function () {});
  }

  function renderPage() {
    ensureLoaded();
    const state = panelState();
    const base = state && state.snapshot ? state.settings : local.settings;
    if (!base) {
      if (local.error) {
        return ui.col({ key: "rb-settings-error", w: "full", pad: 24, gap: 8 }, [
          ui.text("Could not load Review board settings", {
            key: "t",
            size: 13,
            weight: "medium",
            color: "text-strong",
          }),
          ui.text(local.error, { key: "e", size: 11, mono: true, color: "text-weak", wrap: true }),
        ]);
      }
      return ui.col(
        { key: "rb-settings-loading", w: "full", pad: 24, align: "center", justify: "center" },
        [ui.loader({ key: "l", size: 20 })]
      );
    }
    const current = model.normalizeSettings(base);
    return ui.col({ key: "rb-settings", w: "full", gap: 16 }, [
      ui.settingsList({ key: "rb-settings-files", title: "File list" }, [
        ui.settingsRow(
          {
            key: "rb-row-view",
            id: "review-board.tree-view",
            title: "View",
            description: "A hierarchical tree like VS Code's Explorer, or a flat list of changed files.",
          },
          ui.select({
            key: "rb-select-view",
            label: "File list view",
            value: current.treeView,
            options: [
              { value: "tree", label: "Tree" },
              { value: "flat", label: "Flat" },
            ],
            onChange: function (event) {
              update({ treeView: event && event.value === "flat" ? "flat" : "tree" });
            },
          })
        ),
        ui.settingsRow(
          {
            key: "rb-row-density",
            id: "review-board.tree-density",
            title: "Density",
            description: "Row height and indentation of the file list. Compact keeps deep paths out of the way.",
          },
          ui.select({
            key: "rb-select-density",
            label: "File list density",
            value: current.treeDensity,
            options: [
              { value: "compact", label: "Compact" },
              { value: "default", label: "Default" },
              { value: "relaxed", label: "Relaxed" },
            ],
            onChange: function (event) {
              update({ treeDensity: event && event.value ? event.value : "compact" });
            },
          })
        ),
        ui.settingsRow(
          {
            key: "rb-row-group",
            id: "review-board.group-viewed",
            title: "Group viewed files",
            description:
              "Show viewed and unviewed files as separate sections while keeping the folder hierarchy.",
          },
          ui.switch({
            key: "rb-switch-group",
            label: "Group viewed files",
            checked: current.groupViewed,
            onChange: function (event) {
              update({ groupViewed: !!(event && event.checked === true) });
            },
          })
        ),
      ]),
      ui.settingsList({ key: "rb-settings-diff", title: "Diff" }, [
        ui.settingsRow(
          {
            key: "rb-row-wrap",
            id: "review-board.wrap",
            title: "Wrap long lines",
            description: "Wrap long diff lines instead of clipping them.",
          },
          ui.switch({
            key: "rb-switch-wrap",
            label: "Wrap long lines",
            checked: current.wrap,
            onChange: function (event) {
              update({ wrap: !!(event && event.checked === true) });
            },
          })
        ),
      ]),
    ]);
  }

  return {
    id: "review-board",
    title: "Review board",
    description: "How the Review board panel shows changed files, diffs and comments.",
    icon: "settings-gear",
    entries: [
      {
        id: "review-board.tree-view",
        title: "View",
        description: "File list: tree or flat",
        keywords: "review board files",
      },
      {
        id: "review-board.tree-density",
        title: "Density",
        keywords: "review board files compact",
      },
      {
        id: "review-board.group-viewed",
        title: "Group viewed files",
        keywords: "review board viewed",
      },
      {
        id: "review-board.wrap",
        title: "Wrap long lines",
        keywords: "review board diff wrap",
      },
    ],
    render: function (view) {
      const dir = directory();
      const state = panelState();
      const panelVer = state ? state.signal.Version() : 0;
      const version = `${changed.Version()}:${view.dark ? "d" : "l"}:${dir}:${panelVer}:${
        local.key || ""
      }:${local.loading ? 1 : 0}:${local.error || ""}`;
      return view.Memo("review-board-settings", version, function () {
        return renderPage();
      });
    },
  };
};

module.exports = settings;
