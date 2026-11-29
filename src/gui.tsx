import { Command, MenuItem, Panel, Plugin, SettingsPage } from "@opencode/plugin/gui"
import { ReviewPanel } from "./gui/ReviewPanel"
import styles from "./ui/styles.css?inline"
import { ReviewSettingsPage } from "./gui/Settings"

export default Plugin.define({
  i18n: {
    en: {
      "panel.title": "Review board",
      "command.open": "Open review board",
    },
  },
  setup(ctx) {
    const style = document.createElement("style")
    style.dataset.reviewBoard = "shell"
    style.textContent = styles
    document.head.append(style)

    const tab = {
      id: "board",
      get title() {
        return ctx.t("panel.title")
      },
      closable: "compact",
      label: () => (
        <span class="rb-panel-tab-label">
          <ctx.ui.Icon name="file-tree" size="small" />
          <span>{ctx.t("panel.title")}</span>
        </span>
      ),
    } as const

    ctx.add(Panel, {
      id: "board",
      region: "side",
      width: 760,
      wide: true,
      mobile: {
        get title() {
          return ctx.t("panel.title")
        },
        order: 55,
        kind: "menu",
        icon: "file-tree",
      },
      list: (input) => (input.open.includes("board") ? [tab] : []),
      render: (props) => <ReviewPanel ctx={ctx} session={props.session} />,
    })

    ctx.add(MenuItem, (): MenuItem => ({
      menu: "session.panel",
      id: "board",
      title: ctx.t("panel.title"),
      icon: "file-tree",
      run: () => {
        const session = ctx.sessions.current()
        if (session) ctx.layout.open(`${ctx.id}:board`, session)
      },
    }))

    ctx.add(Command, (): Command => ({
      id: "open",
      title: ctx.t("command.open"),
      keywords: "review diff comments viewed",
      section: "session",
      run: () => {
        const session = ctx.sessions.current()
        if (!session) return
        ctx.layout.open(`${ctx.id}:board`, session)
      },
    }))

    ctx.add(SettingsPage, {
      id: "review-board",
      icon: "file-tree",
      get title() {
        return ctx.t("panel.title")
      },
      entries: [
        {
          id: "review-board.tree-view",
          title: "View",
          description: "Tree or flat file list",
          keywords: "review tree flat file list",
        },
        {
          id: "review-board.tree-density",
          title: "Density",
          description: "File list row height and indentation",
          keywords: "review density compact indentation",
        },
        {
          id: "review-board.group-viewed",
          title: "Group viewed files",
          description: "Separate viewed and unviewed files",
          keywords: "review viewed group",
        },
        {
          id: "review-board.wrap",
          title: "Wrap long lines",
          description: "Wrap diff lines",
          keywords: "review wrap lines",
        },
      ],
      render: () => <ReviewSettingsPage ctx={ctx} />,
    })

    return () => style.remove()
  },
})
