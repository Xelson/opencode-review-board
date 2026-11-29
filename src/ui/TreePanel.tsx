import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { FileTree, type FileTreeDensity, type GitStatusEntry } from "@pierre/trees"
import type { ParsedReviewFile, ReviewViewed, TreeDensity, TreeView } from "../core/types"
import { fallbackUi, type ReviewUi } from "./ui"

interface TreePanelProps {
  files: ParsedReviewFile[]
  viewed: ReviewViewed
  selected?: string
  view: TreeView
  density: TreeDensity
  groupViewed: boolean
  theme?: "light" | "dark" | "system"
  ui?: ReviewUi
  onSelect(path: string): void
  onToggleViewed(path: string): void
  onMarkAllViewed(): void
  onUnmarkAllViewed(): void
}

const TREE_CSS = `
[data-file-tree-search-container] {
  padding-inline: 8px;
  margin-block: 4px 6px;
}
[data-type="item"] > [data-item-section="content"] {
  flex: 1 1 auto !important;
  min-width: 0 !important;
}
[data-type="item"] > [data-item-section="decoration"] {
  flex: 0 0 auto !important;
}
[data-file-tree-search-input] {
  padding-inline-start: 28px !important;
  padding-inline-end: 8px !important;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%239a9a9a' stroke-width='2' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='m20 20-3.5-3.5'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: 8px center;
  background-size: 13px 13px;
}
`

export function TreePanel(props: TreePanelProps) {
  const ui = () => props.ui ?? fallbackUi
  const [showViewed, setShowViewed] = createSignal(true)

  const rows = createMemo(() => {
    const viewed = props.viewed
    const isViewed = (file: ParsedReviewFile) => viewed[file.path] === file.viewedKey
    const open = props.files.filter((file) => !isViewed(file))
    const done = props.files.filter(isViewed)

    if (!props.groupViewed) return [{ kind: "files" as const, files: props.files }]
    return [
      { kind: "section" as const, key: "open", title: "Not viewed", count: open.length },
      ...(open.length ? [{ kind: "files" as const, files: open }] : []),
      { kind: "section" as const, key: "viewed", title: "Viewed", count: done.length, collapsible: true },
      ...(showViewed() && done.length ? [{ kind: "files" as const, files: done }] : []),
    ]
  })

  return (
    <div class="rb-tree-panel">
      <div class="rb-tree-toolbar">
        <div class="rb-tree-toolbar-title">Files</div>
        <div class="rb-tree-toolbar-actions">
          <Show when={props.groupViewed}>
            <button
              type="button"
              class="rb-tree-action"
              onClick={() => setShowViewed((value) => !value)}
              title={showViewed() ? "Hide viewed files" : "Show viewed files"}
            >
              {showViewed() ? "Hide" : "Show"}
            </button>
          </Show>
          <button type="button" class="rb-tree-action" onClick={props.onMarkAllViewed} title="Mark all files viewed">
            Mark
          </button>
          <button type="button" class="rb-tree-action" onClick={props.onUnmarkAllViewed} title="Clear all viewed marks">
            Clear
          </button>
        </div>
      </div>
      <Show when={props.view === "tree"} fallback={<FlatTree {...props} rows={rows()} showViewed={showViewed()} setShowViewed={setShowViewed} />}>
        <div class="rb-tree-sections">
          <For each={rows()}>
            {(row) =>
              row.kind === "section" ? (
                <div class="rb-tree-section">
                  <button
                    type="button"
                    class="rb-tree-section-button"
                    onClick={() => row.collapsible && setShowViewed((value) => !value)}
                    disabled={!row.collapsible}
                  >
                    <span class="rb-tree-section-caret">{row.collapsible ? (showViewed() ? "▾" : "▸") : ""}</span>
                    <span>{row.title}</span>
                    <span class="rb-tree-section-count">{row.count}</span>
                  </button>
                </div>
              ) : (
                <FileTreeView
                  files={row.files}
                  viewed={props.viewed}
                  selected={props.selected}
                  density={props.density}
                  theme={props.theme}
                  onSelect={props.onSelect}
                />
              )
            }
          </For>
        </div>
      </Show>
    </div>
  )
}

function statusLabel(status: ParsedReviewFile["status"]) {
  if (status === "added") return "A"
  if (status === "deleted") return "D"
  if (status === "renamed") return "R"
  return "M"
}

function gitStatus(files: ParsedReviewFile[]): GitStatusEntry[] {
  return files.map((file) => ({
    path: file.path,
    status:
      file.status === "added"
        ? "added"
        : file.status === "deleted"
          ? "deleted"
          : file.status === "renamed"
            ? "renamed"
            : "modified",
  }))
}

function densityValue(density: TreeDensity): FileTreeDensity {
  return density
}

function FileTreeView(props: {
  files: ParsedReviewFile[]
  viewed: ReviewViewed
  selected?: string
  density: TreeDensity
  theme?: "light" | "dark" | "system"
  onSelect(path: string): void
}) {
  let host!: HTMLDivElement
  let tree: FileTree | undefined
  let lastPaths = ""
  let lastDensity: TreeDensity | undefined
  let mounted = false

  const paths = () => props.files.map((file) => file.path)
  const theme = () => (props.theme === "system" || !props.theme ? "light dark" : props.theme)

  const applyTheme = () => {
    if (!host) return
    const container = host.firstElementChild as HTMLElement | null
    if (container) container.style.colorScheme = theme()
    host.style.setProperty("--trees-bg-override", "var(--rb-bg-deep)")
    host.style.setProperty("--trees-fg-override", "var(--rb-fg)")
    host.style.setProperty("--trees-fg-muted-override", "var(--rb-muted)")
    host.style.setProperty("--trees-border-color-override", "var(--rb-border)")
    host.style.setProperty("--trees-input-bg-override", "var(--rb-bg)")
    host.style.setProperty("--trees-selected-bg-override", "var(--rb-layer-strong)")
    host.style.setProperty("--trees-selected-fg-override", "var(--rb-fg)")
    host.style.setProperty("--trees-scrollbar-thumb-override", "var(--rb-border)")
  }

  const applyDensity = () => {
    if (!host) return
    const values =
      props.density === "compact"
        ? { density: "0.8", gap: "2px", pad: "4px", font: "10px", row: "22px" }
        : props.density === "relaxed"
          ? { density: "1.15", gap: "8px", pad: "8px", font: "12px", row: "30px" }
          : { density: "1", gap: "5px", pad: "6px", font: "11px", row: "26px" }
    host.style.setProperty("--trees-density-override", values.density)
    host.style.setProperty("--trees-level-gap-override", values.gap)
    host.style.setProperty("--trees-padding-inline-override", values.pad)
    host.style.setProperty("--trees-font-size-override", values.font)
    host.style.setProperty("--trees-item-height", values.row)
    host.style.setProperty("--trees-font-family-override", "var(--font-family-sans, system-ui)")
    lastDensity = props.density
  }

  const mount = () => {
    if (!host) return
    applyTheme()
    applyDensity()
    tree?.cleanUp()
    host.replaceChildren()
    tree = new FileTree({
      paths: paths(),
      initialExpansion: "open",
      density: densityValue(props.density),
      search: true,
      flattenEmptyDirectories: true,
      icons: { set: "minimal", colored: false },
      unsafeCSS: TREE_CSS,
      onSelectionChange(selected) {
        const path = selected[0]
        if (path && props.files.some((file) => file.path === path) && path !== props.selected) props.onSelect(path)
      },
    })
    tree.render({ containerWrapper: host })
    lastPaths = paths().join("\0")
    requestAnimationFrame(applyTheme)
  }

  onMount(() => {
    mount()
    mounted = true
  })

  createEffect(() => {
    const density = props.density
    if (!mounted || density === lastDensity) return
    mount()
  })

  createEffect(() => {
    props.theme
    if (mounted) applyTheme()
  })

  createEffect(() => {
    const next = paths().join("\0")
    if (!tree || next === lastPaths) return
    lastPaths = next
    tree.resetPaths(paths())
  })

  createEffect(() => {
  })

  createEffect(() => {
    if (!tree || !props.selected) return
    const item = tree.getItem(props.selected)
    if (item && !item.isSelected()) item.select()
    tree.scrollToPath(props.selected, { focus: false, offset: "nearest" })
  })

  onCleanup(() => tree?.cleanUp())

  return <div class="rb-tree-host" ref={host} style={{ height: "100%" }} />
}

function splitPath(path: string) {
  const index = path.lastIndexOf("/")
  if (index < 0) return { dir: "", name: path }
  return { dir: path.slice(0, index + 1), name: path.slice(index + 1) }
}

interface FlatRow {
  kind: "section" | "file"
  key: string
  title?: string
  count?: number
  file?: ParsedReviewFile
  viewed?: boolean
}

function FlatTree(props: TreePanelProps & {
  rows: ReturnType<typeof rowsShape>
  showViewed: boolean
  setShowViewed: (value: boolean | ((value: boolean) => boolean)) => void
}) {
  let scroll!: HTMLDivElement
  const [scrollTop, setScrollTop] = createSignal(0)
  const [viewport, setViewport] = createSignal(0)
  const rowHeight = 24

  const flatRows = createMemo<FlatRow[]>(() => {
    const result: FlatRow[] = []
    for (const row of props.rows) {
      if (row.kind === "section") {
        result.push({ kind: "section", key: row.key, title: row.title, count: row.count })
        continue
      }
      for (const file of row.files) {
        result.push({
          kind: "file",
          key: file.path,
          file,
          viewed: props.viewed[file.path] === file.viewedKey,
        })
      }
    }
    return result
  })

  onMount(() => {
    const observer = new ResizeObserver(() => setViewport(scroll.clientHeight))
    observer.observe(scroll)
    setViewport(scroll.clientHeight)
    onCleanup(() => observer.disconnect())
  })

  createEffect(() => {
    flatRows()
    if (scroll) {
      scroll.scrollTop = 0
      setScrollTop(0)
    }
  })

  const range = createMemo(() => {
    const total = flatRows().length
    const start = Math.max(0, Math.floor(scrollTop() / rowHeight) - 8)
    const count = Math.ceil((viewport() || 360) / rowHeight) + 16
    return { start, end: Math.min(total, start + count), total }
  })

  return (
    <div class="rb-flat-tree" ref={scroll} onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}>
      <div style={{ height: `${range().total * rowHeight}px`, position: "relative" }}>
        <For each={flatRows().slice(range().start, range().end)}>
          {(row, index) => {
            const absoluteIndex = () => range().start + index()
            return (
              <div
                class={`rb-flat-row ${row.kind === "section" ? "rb-flat-section" : ""} ${row.file?.path === props.selected ? "rb-flat-selected" : ""}`}
                style={{
                  position: "absolute",
                  top: "0",
                  left: "0",
                  width: "100%",
                  transform: `translateY(${absoluteIndex() * rowHeight}px)`,
                  height: `${rowHeight}px`,
                }}
                onClick={() => {
                  if (row.kind === "file" && row.file) props.onSelect(row.file.path)
                }}
              >
                <Show
                  when={row.kind === "file"}
                  fallback={
                    <button
                      type="button"
                      class="rb-flat-section-button"
                      onClick={() => props.setShowViewed((value) => !value)}
                    >
                      <span>{row.title}</span>
                      <span class="rb-tree-section-count">{row.count}</span>
                    </button>
                  }
                >
                  <span class={`rb-status rb-status-${row.file!.status}`}>{statusLabel(row.file!.status)}</span>
                  <span class="rb-flat-path" title={row.file?.path}>
                    <span class="rb-flat-dir">{splitPath(row.file?.path ?? "").dir}</span>
                    <span class="rb-flat-name">{splitPath(row.file?.path ?? "").name}</span>
                  </span>
                  <span class="rb-flat-stats">
                    <span class="rb-add">+{row.file!.additions}</span>
                    <span class="rb-del">-{row.file!.deletions}</span>
                  </span>
                  <button
                    type="button"
                    class={`rb-viewed-dot ${row.viewed ? "is-viewed" : ""}`}
                    title={row.viewed ? "Mark unviewed" : "Mark viewed"}
                    onClick={(event) => {
                      event.stopPropagation()
                      if (row.file) props.onToggleViewed(row.file.path)
                    }}
                  >
                    {row.viewed ? "✓" : ""}
                  </button>
                </Show>
              </div>
            )
          }}
        </For>
      </div>
    </div>
  )
}

// Only used for the shape of `rows` in FlatTree props.
function rowsShape() {
  return [] as ({ kind: "section"; key: string; title: string; count: number; collapsible?: boolean } | {
    kind: "files"
    files: ParsedReviewFile[]
  })[]
}
