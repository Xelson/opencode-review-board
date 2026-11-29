import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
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

interface FileGroup {
  title?: string
  count?: number
  files: ParsedReviewFile[]
}

const DENSITY = {
  compact: { height: 22, indent: 10, font: 10 },
  default: { height: 26, indent: 14, font: 11 },
  relaxed: { height: 30, indent: 18, font: 12 },
} as const

export function TreePanel(props: TreePanelProps) {
  const ui = () => props.ui ?? fallbackUi
  const UI = {
    get IconButton() {
      return (props.ui ?? fallbackUi).IconButton
    },
    get Tooltip() {
      return (props.ui ?? fallbackUi).Tooltip
    },
  }
  const [showViewed, setShowViewed] = createSignal(true)
  const [query, setQuery] = createSignal("")

  const filtered = createMemo(() => {
    const value = query().trim().toLowerCase()
    if (!value) return props.files
    return props.files.filter((file) => file.path.toLowerCase().includes(value))
  })

  const groups = createMemo<FileGroup[]>(() => {
    const files = filtered()
    const isViewed = (file: ParsedReviewFile) => props.viewed[file.path] === file.viewedKey
    if (query().trim() || !props.groupViewed) return [{ files }]
    const open = files.filter((file) => !isViewed(file))
    const done = files.filter(isViewed)
    return [
      { title: "Not viewed", count: open.length, files: open },
      {
        title: "Viewed",
        count: done.length,
        files: showViewed() ? done : [],
      },
    ]
  })

  return (
    <div class="rb-tree-panel">
      <div class="rb-tree-toolbar">
        <div class="rb-tree-toolbar-title">Files</div>
        <div class="rb-tree-toolbar-actions">
          <Show when={props.groupViewed && !query().trim()}>
            <UI.Tooltip value={showViewed() ? "Hide viewed files" : "Show viewed files"}>
              <UI.IconButton
                icon={showViewed() ? "outline-eye-slash" : "outline-eye"}
                size="small"
                label={showViewed() ? "Hide viewed files" : "Show viewed files"}
                onClick={() => setShowViewed((value) => !value)}
              />
            </UI.Tooltip>
          </Show>
          <UI.Tooltip value="Mark all files as viewed">
            <UI.IconButton
              icon="checklist"
              size="small"
              label="Mark all files as viewed"
              onClick={props.onMarkAllViewed}
            />
          </UI.Tooltip>
          <UI.Tooltip value="Clear all viewed marks">
            <UI.IconButton
              icon="circle-x"
              size="small"
              label="Clear all viewed marks"
              onClick={props.onUnmarkAllViewed}
            />
          </UI.Tooltip>
        </div>
      </div>

      <div class="rb-tree-search-wrap">
        <input
          class="rb-tree-search"
          type="search"
          value={query()}
          placeholder="Filter files…"
          aria-label="Filter files"
          onInput={(event) => setQuery(event.currentTarget.value)}
        />
      </div>

      <div class="rb-tree-sections">
        <Show
          when={props.view === "tree"}
          fallback={
            <FlatFiles
              groups={groups()}
              viewed={props.viewed}
              selected={props.selected}
              density={props.density}
              onSelect={props.onSelect}
              onToggleViewed={props.onToggleViewed}
            />
          }
        >
          <PathFiles
            groups={groups()}
            viewed={props.viewed}
            selected={props.selected}
            density={props.density}
            ui={ui()}
            onSelect={props.onSelect}
            onToggleViewed={props.onToggleViewed}
          />
        </Show>
      </div>
    </div>
  )
}

interface VirtualProps {
  count: number
  rowHeight: number
  render(index: number): import("solid-js").JSX.Element
}

function VirtualList(props: VirtualProps) {
  let scroll!: HTMLDivElement
  const [scrollTop, setScrollTop] = createSignal(0)
  const [viewport, setViewport] = createSignal(0)

  onMount(() => {
    const observer = new ResizeObserver(() => setViewport(scroll.clientHeight))
    observer.observe(scroll)
    setViewport(scroll.clientHeight)
    onCleanup(() => observer.disconnect())
  })

  const range = createMemo(() => {
    const start = Math.max(0, Math.floor(scrollTop() / props.rowHeight) - 8)
    const count = Math.ceil((viewport() || 360) / props.rowHeight) + 16
    return { start, end: Math.min(props.count, start + count) }
  })

  return (
    <div class="rb-virtual" ref={scroll} onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}>
      <div style={{ height: `${props.count * props.rowHeight}px`, position: "relative" }}>
        <For each={Array.from({ length: Math.max(0, range().end - range().start) }, (_, index) => range().start + index)}>
          {(index) => (
            <div
              style={{
                position: "absolute",
                top: "0",
                left: "0",
                width: "100%",
                transform: `translateY(${index * props.rowHeight}px)`,
                height: `${props.rowHeight}px`,
              }}
            >
              {props.render(index)}
            </div>
          )}
        </For>
      </div>
    </div>
  )
}

function statusLabel(status: ParsedReviewFile["status"]) {
  if (status === "added") return "A"
  if (status === "deleted") return "D"
  if (status === "renamed") return "R"
  return "M"
}

function splitPath(path: string) {
  const index = path.lastIndexOf("/")
  if (index < 0) return { dir: "", name: path }
  return { dir: path.slice(0, index + 1), name: path.slice(index + 1) }
}

function SectionRow(props: { title: string; count: number }) {
  return (
    <div class="rb-tree-section-row">
      <span>{props.title}</span>
      <span class="rb-tree-section-count">{props.count}</span>
    </div>
  )
}

function FlatFiles(props: {
  groups: FileGroup[]
  viewed: ReviewViewed
  selected?: string
  density: TreeDensity
  onSelect(path: string): void
  onToggleViewed(path: string): void
}) {
  const height = () => DENSITY[props.density].height
  const rows = createMemo(() => {
    const result: ({ kind: "section"; group: FileGroup } | { kind: "file"; file: ParsedReviewFile })[] = []
    for (const group of props.groups) {
      if (group.title) result.push({ kind: "section", group })
      for (const file of group.files) result.push({ kind: "file", file })
    }
    return result
  })

  return (
    <VirtualList
      count={rows().length}
      rowHeight={height()}
      render={(index) => {
        const row = rows()[index]
        if (row.kind === "section") return <SectionRow title={row.group.title!} count={row.group.count!} />
        const file = row.file
        const viewed = () => props.viewed[file.path] === file.viewedKey
        const path = () => splitPath(file.path)
        return (
          <div
            class={`rb-flat-row ${file.path === props.selected ? "rb-flat-selected" : ""}`}
            onClick={() => props.onSelect(file.path)}
          >
            <span class={`rb-status rb-status-${file.status}`}>{statusLabel(file.status)}</span>
            <span class="rb-flat-path" title={file.path}>
              <span class="rb-flat-dir">{path().dir}</span>
              <span class="rb-flat-name">{path().name}</span>
            </span>
            <span class="rb-flat-stats">
              <span class="rb-add">+{file.additions}</span>
              <span class="rb-del">-{file.deletions}</span>
            </span>
            <button
              type="button"
              class={`rb-viewed-dot ${viewed() ? "is-viewed" : ""}`}
              title={viewed() ? "Mark unviewed" : "Mark viewed"}
              onClick={(event) => {
                event.stopPropagation()
                props.onToggleViewed(file.path)
              }}
            >
              {viewed() ? "✓" : ""}
            </button>
          </div>
        )
      }}
    />
  )
}

interface TreeNode {
  kind: "folder" | "file"
  path: string
  name: string
  depth: number
  file?: ParsedReviewFile
  children: TreeNode[]
}

function buildTree(files: ParsedReviewFile[]) {
  const roots: TreeNode[] = []
  const folders = new Map<string, TreeNode>()

  const folder = (path: string, name: string, depth: number, parent: TreeNode[]) => {
    const existing = folders.get(path)
    if (existing) return existing
    const node: TreeNode = { kind: "folder", path, name, depth, children: [] }
    folders.set(path, node)
    parent.push(node)
    return node
  }

  for (const file of files) {
    const parts = file.path.split("/")
    let parent = roots
    let prefix = ""
    parts.forEach((part, index) => {
      prefix += `${index === 0 ? "" : "/"}${part}`
      if (index === parts.length - 1) {
        parent.push({ kind: "file", path: file.path, name: part, depth: index, file, children: [] })
        return
      }
      const node = folder(`${prefix}/`, part, index, parent)
      parent = node.children
    })
  }

  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "folder" ? -1 : 1))
    nodes.forEach((node) => sort(node.children))
  }
  sort(roots)
  return roots
}

function PathFiles(props: {
  groups: FileGroup[]
  viewed: ReviewViewed
  selected?: string
  density: TreeDensity
  ui: ReviewUi
  onSelect(path: string): void
  onToggleViewed(path: string): void
}) {
  const [closed, setClosed] = createSignal<Record<string, boolean>>({})
  const metrics = () => DENSITY[props.density]

  const rows = createMemo(() => {
    const result: ({ kind: "section"; group: FileGroup } | { kind: "node"; node: TreeNode })[] = []
    for (const group of props.groups) {
      if (group.title) result.push({ kind: "section", group })
      const walk = (nodes: TreeNode[]) => {
        for (const node of nodes) {
          result.push({ kind: "node", node })
          if (node.kind === "folder" && !closed()[node.path]) walk(node.children)
        }
      }
      walk(buildTree(group.files))
    }
    return result
  })

  const toggle = (path: string) => setClosed((current) => ({ ...current, [path]: !current[path] }))

  return (
    <VirtualList
      count={rows().length}
      rowHeight={metrics().height}
      render={(index) => {
        const row = rows()[index]
        if (row.kind === "section") return <SectionRow title={row.group.title!} count={row.group.count!} />
        const node = row.node
        const isFolder = node.kind === "folder"
        const expanded = isFolder && !closed()[node.path]
        const file = node.file
        const viewed = !!file && props.viewed[file.path] === file.viewedKey
        return (
          <div
            class={`rb-tree-row ${file?.path === props.selected ? "rb-tree-selected" : ""}`}
            style={{ "padding-left": `${6 + node.depth * metrics().indent}px` }}
            onClick={() => {
              if (isFolder) toggle(node.path)
              else if (file) props.onSelect(file.path)
            }}
          >
            <button
              type="button"
              class="rb-tree-chevron"
              tabIndex={-1}
              aria-label={expanded ? "Collapse folder" : "Expand folder"}
              onClick={(event) => {
                event.stopPropagation()
                if (isFolder) toggle(node.path)
              }}
            >
              {isFolder ? (expanded ? "▾" : "▸") : ""}
            </button>
            <span class="rb-tree-icon">
              <props.ui.Icon name={isFolder ? "folder" : "file-document"} size="small" />
            </span>
            <span class="rb-tree-name" title={node.path}>
              {node.name}
            </span>
            <Show when={file}>
              <span class={`rb-status rb-status-${file!.status}`}>{statusLabel(file!.status)}</span>
              <span class="rb-flat-stats">
                <span class="rb-add">+{file!.additions}</span>
                <span class="rb-del">-{file!.deletions}</span>
              </span>
              <button
                type="button"
                class={`rb-viewed-dot ${viewed ? "is-viewed" : ""}`}
                title={viewed ? "Mark unviewed" : "Mark viewed"}
                onClick={(event) => {
                  event.stopPropagation()
                  props.onToggleViewed(file!.path)
                }}
              >
                {viewed ? "✓" : ""}
              </button>
            </Show>
          </div>
        )
      }}
    />
  )
}
