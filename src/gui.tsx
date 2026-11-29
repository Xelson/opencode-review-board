import { Command, Panel, Plugin, SettingsPage } from "@opencode/plugin/gui"
import { ReviewPanel } from "./gui/ReviewPanel"
import { ReviewSettingsPage } from "./gui/Settings"

export default Plugin.define({
  i18n: {
    en: {
      "panel.title": "Review board",
      "command.open": "Open review board",
    },
  },
  setup(ctx) {
    const tab = {
      id: "board",
      get title() {
        return ctx.t("panel.title")
      },
      pinned: true,
      fallback: true,
      closable: false,
    } as const

    ctx.add(Panel, {
      id: "board",
      region: "side",
      width: 760,
      wide: true,
      list: () => [tab],
      render: (props) => <ReviewPanel ctx={ctx} session={props.session} />,
    })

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
  },
})
