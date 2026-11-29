import { createEffect, createSignal } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import { DEFAULT_SETTINGS, type ReviewSettings } from "../core/types"
import { ReviewRpc } from "../rpc"

export function ReviewSettingsPage(props: { ctx: Context }) {
  const [settings, setSettings] = createSignal<ReviewSettings>({ ...DEFAULT_SETTINGS })
  const [reviewID, setReviewID] = createSignal<string>()

  const rpc = () => props.ctx.client.rpc(ReviewRpc)

  const load = async () => {
    const session = props.ctx.sessions.current()
    const directory = session?.directory ?? session?.listedProject?.worktree ?? session?.project?.worktree
    if (!directory) return
    const id = `${directory}:branch`
    setReviewID(id)
    try {
      const state = (await rpc().state({ reviewID: id })) as { settings?: ReviewSettings }
      if (state.settings) setSettings({ ...DEFAULT_SETTINGS, ...state.settings })
    } catch {}
  }

  createEffect(() => {
    void props.ctx.sessions.current()?.listedProject?.worktree
    void props.ctx.sessions.current()?.project?.worktree
    void props.ctx.sessions.current()?.directory
    void load()
  })

  const update = (patch: Partial<ReviewSettings>) => {
    const next = { ...settings(), ...patch }
    setSettings(next)
    const id = reviewID()
    if (id) void rpc().settingsSet({ reviewID: id, settings: next }).catch(() => {})
  }

  return (
    <props.ctx.ui.SettingsLayout
      title="Review board"
      description="How the Review board panel shows changed files, diffs and comments."
    >
      <props.ctx.ui.SettingsSection title="File list">
        <props.ctx.ui.SettingsRow
          id="review-board.tree-view"
          title="View"
          description="A hierarchical tree like VS Code's Explorer, or a flat list of changed files."
        >
          <props.ctx.ui.Select
            label="File list view"
            value={settings().treeView}
            options={[
              { value: "tree", label: "Tree" },
              { value: "flat", label: "Flat" },
            ]}
            onChange={(value) => update({ treeView: value })}
          />
        </props.ctx.ui.SettingsRow>
        <props.ctx.ui.SettingsRow
          id="review-board.tree-density"
          title="Density"
          description="Row height and indentation of the file list. Compact keeps deep paths out of the way."
        >
          <props.ctx.ui.Select
            label="File list density"
            value={settings().treeDensity}
            options={[
              { value: "compact", label: "Compact" },
              { value: "default", label: "Default" },
              { value: "relaxed", label: "Relaxed" },
            ]}
            onChange={(value) => update({ treeDensity: value })}
          />
        </props.ctx.ui.SettingsRow>
        <props.ctx.ui.SettingsRow
          id="review-board.group-viewed"
          title="Group viewed files"
          description="Show viewed and unviewed files as separate sections while keeping the folder hierarchy."
        >
          <props.ctx.ui.Switch
            label="Group viewed files"
            hideLabel
            checked={settings().groupViewed}
            onChange={(checked) => update({ groupViewed: checked })}
          />
        </props.ctx.ui.SettingsRow>
      </props.ctx.ui.SettingsSection>

      <props.ctx.ui.SettingsSection title="Diff">
        <props.ctx.ui.SettingsRow
          id="review-board.wrap"
          title="Wrap long lines"
          description="Wrap long diff lines instead of scrolling horizontally. The diff is always vertical."
        >
          <props.ctx.ui.Switch
            label="Wrap long lines"
            hideLabel
            checked={settings().wrap}
            onChange={(checked) => update({ wrap: checked })}
          />
        </props.ctx.ui.SettingsRow>
      </props.ctx.ui.SettingsSection>
    </props.ctx.ui.SettingsLayout>
  )
}
