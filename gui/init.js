// Review board: native OpenCode Desktop (Psychoscript) GUI part. The server half in
// `src/server` keeps the review state, agent tools and RPC; this window half renders the panel
// and talks to it through RPC.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const panel = require("./panel");
const settings = require("./settings");

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server");
  const Layout = ctx.GetService("Layout");
  const Store = ctx.GetService("Store");
  const Sessions = ctx.GetService("Sessions");
  const Toast = ctx.GetService("Toast");
  const Dialog = ctx.GetService("Dialog");

  // Editors allocated during setup keep stable host slots across renders and hot reloads.
  // The panel and its fullscreen dialog are separate live surfaces, so each gets its own
  // editors: two fields sharing one TextEdit conflict over focus and edits.
  function createEditorSet() {
    const replies = [];
    for (let index = 0; index < 8; index++) {
      replies.push(ctx.CreateEditor(""));
    }
    return {
      search: ctx.CreateEditor(""),
      composer: ctx.CreateEditor(""),
      replies: replies,
    };
  }
  const editorSets = {
    panel: createEditorSet(),
    fullscreen: createEditorSet(),
  };

  const prefsValue = Store.Value("prefs", {
    modes: {},
    bases: {},
    groups: {},
    selected: {},
    sidebarWidth: 300,
    sidebarOpen: true,
  });

  const env = {
    ctx: ctx,
    ui: ui,
    Server: Server,
    Layout: Layout,
    Store: Store,
    Sessions: Sessions,
    Toast: Toast,
    Dialog: Dialog,
    states: new Map(),
    cache: new Map(),
    panel: panel,
    editorSets: editorSets,
  };

  env.prefs = {
    read: function () {
      const value = prefsValue.Get();
      if (!value || typeof value !== "object") {
        return { modes: {}, bases: {}, groups: {}, selected: {}, sidebarWidth: 300, sidebarOpen: true };
      }
      return {
        modes: value.modes && typeof value.modes === "object" ? value.modes : {},
        bases: value.bases && typeof value.bases === "object" ? value.bases : {},
        groups: value.groups && typeof value.groups === "object" ? value.groups : {},
        selected: value.selected && typeof value.selected === "object" ? value.selected : {},
        sidebarWidth: typeof value.sidebarWidth === "number" ? value.sidebarWidth : 300,
        sidebarOpen: value.sidebarOpen !== false,
      };
    },
    update: function (mutate) {
      const current = env.prefs.read();
      const next = {
        modes: Object.assign({}, current.modes),
        bases: Object.assign({}, current.bases),
        groups: Object.assign({}, current.groups),
        selected: Object.assign({}, current.selected),
        sidebarWidth: current.sidebarWidth,
        sidebarOpen: current.sidebarOpen,
      };
      mutate(next);
      prefsValue.Set(next);
    },
  };

  Server.OnEvent("rpc.review-board.").Connect(function (event) {
    panel.onServerEvent(env, event);
  });

  ctx.AddPanel({
    id: "review",
    title: "Review board",
    description: "Git changes with inline comment threads, viewed marks and a commented-files view",
    icon: "comment",
    order: 40,
    width: 520,
    mobile: { title: "Review", order: 40, kind: "tab", icon: "comment" },
    render: function (view, props) {
      return panel.render(env, view, props);
    },
  });

  ctx.AddDialog({
    id: "fullscreen",
    title: "Review board",
    size: "fullscreen",
    render: function (view, props) {
      return panel.renderFullscreen(env, view, props && props.data ? props.data : {});
    },
  });

  ctx.AddSettingsPage(settings.page(env));

  ctx.AddCommand({
    id: "open",
    title: "Review board: Open review",
    description: "Open the Review board panel for this session",
    group: "View",
    run: function () {
      Layout.OpenPanel("review");
    },
  });

  ctx.Disposing.Connect(function () {
    panel.dispose(env);
  });
});
