import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import type { ReviewFile, ReviewThread, ReviewViewed, TreeDensity, TreeView } from "../core/types"
import { commentStates } from "../core/comments"
import { fallbackUi, type ReviewUi } from "./ui"

interface TreePanelProps {
  files: ReviewFile[]
  threads?: ReviewThread[]
  /** "With comments" view: group by unresolved/resolved and hide every viewed affordance. */
  commentsView?: boolean
  viewed: ReviewViewed
  selected?: string
  view: TreeView
  density: TreeDensity
  groupViewed: boolean
  storageKey?: string
  stateKey?: string
  theme?: "light" | "dark" | "system"
  ui?: ReviewUi
  onSelect(path: string): void
  onToggleViewed(path: string): void
  onSetViewed(paths: string[], viewed: boolean): void
  onMarkAllViewed(): void
  onUnmarkAllViewed(): void
}

interface FileGroup {
  key?: string
  title?: string
  count?: number
  collapsed?: boolean
  files: ReviewFile[]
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
  const collapseKey = () => {
    const key = props.stateKey ?? props.storageKey
    return key ? `review-board:groups:${key}` : undefined
  }
  const readCollapsed = (key: string | undefined) => {
    if (!key) return {}
    try {
      return JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, boolean>
    } catch {
      return {}
    }
  }
  const [collapsed, setCollapsed] = createSignal<Record<string, boolean>>(readCollapsed(collapseKey()))
  let loadedCollapseKey: string | undefined

  createEffect(() => {
    const key = collapseKey()
    if (!key || key === loadedCollapseKey) return
    loadedCollapseKey = key
    setCollapsed(readCollapsed(key))
  })

  createEffect(() => {
    const key = collapseKey()
    if (!key || key !== loadedCollapseKey) return
    try {
      localStorage.setItem(key, JSON.stringify(collapsed()))
    } catch {}
  })

  const [query, setQuery] = createSignal("")

  const filtered = createMemo(() => {
    const value = query().trim().toLowerCase()
    if (!value) return props.files
    return props.files.filter((file) => file.path.toLowerCase().includes(value))
  })

  const groups = createMemo<FileGroup[]>(() => {
    const files = filtered()
    if (props.commentsView) {
      const states = commentStates(props.threads ?? [])
      const unresolved = files.filter((file) => (states.get(file.path)?.unresolved ?? 0) > 0)
      const resolved = files.filter((file) => {
        const state = states.get(file.path)
        return !!state && state.unresolved === 0 && state.resolved > 0
      })
      const sections: FileGroup[] = []
      if (unresolved.length)
        sections.push({
          key: "unresolved",
          title: "Unresolved",
          count: unresolved.length,
          collapsed: collapsed().unresolved,
          files: collapsed().unresolved ? [] : unresolved,
        })
      if (resolved.length)
        sections.push({
          key: "resolved",
          title: "Resolved",
          count: resolved.length,
          collapsed: collapsed().resolved,
          files: collapsed().resolved ? [] : resolved,
        })
      return sections
    }
    const isViewed = (file: ReviewFile) => props.viewed[file.path] === file.viewedKey
    if (query().trim() || !props.groupViewed) return [{ files }]
    const open = files.filter((file) => !isViewed(file))
    const done = files.filter(isViewed)
    return [
      {
        key: "viewed",
        title: "Viewed",
        count: done.length,
        collapsed: collapsed().viewed,
        files: collapsed().viewed ? [] : done,
      },
      {
        key: "open",
        title: "Not viewed",
        count: open.length,
        collapsed: collapsed().open,
        files: collapsed().open ? [] : open,
      },
    ]
  })

  const viewedCount = createMemo(
    () => props.files.filter((file) => props.viewed[file.path] === file.viewedKey).length,
  )
  const viewedPercent = () =>
    props.files.length ? Math.round((viewedCount() / props.files.length) * 100) : 0

  const toggleGroup = (key: string) => setCollapsed((current) => ({ ...current, [key]: !current[key] }))

  return (
    <div class="rb-tree-panel">
      <div class="rb-tree-toolbar">
        <div class="rb-tree-toolbar-title">
          <span>Files</span>
          <Show when={query().trim()}>
            <span class="rb-tree-toolbar-count">
              {filtered().length} / {props.files.length}
            </span>
          </Show>
        </div>
        <div class="rb-tree-toolbar-actions">
          <Show when={!props.commentsView}>
            <Show when={props.groupViewed && !query().trim()}>
              <UI.Tooltip value={collapsed().viewed ? "Show viewed files" : "Hide viewed files"}>
                <UI.IconButton
                  icon={collapsed().viewed ? "outline-eye" : "outline-eye-slash"}
                  size="small"
                  label={collapsed().viewed ? "Show viewed files" : "Hide viewed files"}
                  onClick={() => setCollapsed((value) => ({ ...value, viewed: !value.viewed }))}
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
          </Show>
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
        <Show when={!props.commentsView}>
          <div
            class="rb-tree-progress"
            role="progressbar"
            aria-label="Files viewed"
            aria-valuemin={0}
            aria-valuemax={Math.max(1, props.files.length)}
            aria-valuenow={viewedCount()}
            title={`${viewedCount()} of ${props.files.length} files viewed`}
          >
            <div class="rb-tree-progress-track">
              <div class="rb-tree-progress-fill" style={{ width: `${viewedPercent()}%` }} />
            </div>
            <span class="rb-tree-progress-label">
              {viewedCount()} / {props.files.length}
            </span>
          </div>
        </Show>
      </div>

      <div class="rb-tree-sections">
        <Show
          when={props.view === "tree"}
          fallback={
            <FlatFiles
              groups={groups()}
              commentsView={props.commentsView}
              viewed={props.viewed}
              selected={props.selected}
              density={props.density}
              onSelect={props.onSelect}
              onToggleViewed={props.onToggleViewed}
              onToggleGroup={toggleGroup}
              storageKey={props.storageKey}
            />
          }
        >
          <PathFiles
            groups={groups()}
            commentsView={props.commentsView}
            viewed={props.viewed}
            selected={props.selected}
            density={props.density}
            ui={ui()}
            onSelect={props.onSelect}
            onToggleViewed={props.onToggleViewed}
            onSetViewed={props.onSetViewed}
            onToggleGroup={toggleGroup}
            allFiles={filtered()}
            storageKey={props.storageKey}
          />
        </Show>
      </div>
    </div>
  )
}

interface VirtualProps {
  count: number
  rowHeight: number
  storageKey?: string
  sticky?(index: number): boolean
  render(index: number): import("solid-js").JSX.Element
}

function VirtualList(props: VirtualProps) {
  let scroll!: HTMLDivElement
  const [scrollTop, setScrollTop] = createSignal(0)
  const [viewport, setViewport] = createSignal(0)

  const storage = () => (props.storageKey ? `review-board:tree:${props.storageKey}` : undefined)
  const savedScroll = () => Number(storage() ? sessionStorage.getItem(storage()!) : 0)
  const initialSaved = (() => {
    try {
      return savedScroll()
    } catch {
      return 0
    }
  })()
  let restored = false
  let revealed = false
  let scrolledByUser = false
  let saveTimer: number | undefined
  let frame = 0
  const reveal = () => {
    if (revealed) return
    revealed = true
    if (scroll) scroll.style.visibility = ""
  }

  const applySaved = () => {
    if (restored || scrolledByUser || !scroll) {
      reveal()
      return
    }
    const saved = savedScroll()
    if (!saved) {
      reveal()
      return
    }
    const max = Math.max(0, scroll.scrollHeight - scroll.clientHeight)
    const target = Math.min(saved, max)
    scroll.scrollTop = target
    if (Math.abs(scroll.scrollTop - target) < 1) {
      restored = true
      reveal()
    }
  }

  let activeStorageKey: string | undefined

  // Each review (mode/base) owns its own list offset. Resetting on the key change keeps the
  // previous mode's deep offset from being clamped into a jump under the pointer.
  createEffect(() => {
    const key = storage()
    const initial = activeStorageKey === undefined
    if (key === activeStorageKey) return
    activeStorageKey = key
    if (initial) return
    restored = false
    scrolledByUser = false
    reveal()
    if (scroll) scroll.scrollTop = 0
    setScrollTop(0)
  })

  createEffect(() => {
    if (props.count === 0) return
    requestAnimationFrame(applySaved)
  })

  onMount(() => {
    const observer = new ResizeObserver(() => setViewport(scroll.clientHeight))
    observer.observe(scroll)
    setViewport(scroll.clientHeight)
    requestAnimationFrame(applySaved)
    setTimeout(applySaved, 120)
    setTimeout(() => {
      applySaved()
      reveal()
    }, 350)
    const save = () => {
      const key = storage()
      if (key) sessionStorage.setItem(key, String(scroll.scrollTop))
    }
    const scheduleSave = () => {
      if (saveTimer !== undefined) return
      saveTimer = window.setTimeout(() => {
        saveTimer = undefined
        save()
      }, 150)
    }
    let latest = 0
    const onScroll = () => {
      latest = scroll.scrollTop
      scrolledByUser = true
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0
          setScrollTop(latest)
        })
      }
      scheduleSave()
    }
    scroll.addEventListener("scroll", onScroll, { passive: true })
    onCleanup(() => {
      if (frame) cancelAnimationFrame(frame)
      if (saveTimer !== undefined) clearTimeout(saveTimer)
      save()
      scroll.removeEventListener("scroll", onScroll)
      observer.disconnect()
    })
  })

  const range = createMemo(() => {
    const rowHeight = Math.max(1, props.rowHeight)
    const rows = Math.max(0, props.count)
    const visible = Math.ceil((viewport() || 360) / rowHeight)
    // Clamp against the current count: after a mode switch the list shrinks before the
    // clamped scrollTop lands in a signal, and an unclamped window would render no rows.
    const start = Math.max(0, Math.min(Math.floor(scrollTop() / rowHeight) - 8, rows - visible))
    return { start, end: Math.min(rows, start + visible + 16) }
  })

  // Section headers live in the flow at their group offsets so position: sticky can pin them for the
  // whole list. Virtualized rows are absolute, so scrolling past a header no longer unmounts it.
  const pinned = createMemo(() => {
    if (!props.sticky) return []
    const result: { index: number; gap: number }[] = []
    let previous = 0
    for (let index = 0; index < props.count; index++) {
      if (!props.sticky(index)) continue
      result.push({ index, gap: index - previous })
      previous = index + 1
    }
    return result
  })

  const visible = createMemo(() => {
    const result: number[] = []
    for (let index = range().start; index < range().end; index++) {
      if (!props.sticky?.(index)) result.push(index)
    }
    return result
  })

  return (
    <div
      class="rb-virtual"
      ref={scroll}
      style={initialSaved > 0 ? { visibility: "hidden" } : undefined}
    >
      <div style={{ position: "relative", height: `${props.count * props.rowHeight}px` }}>
        <For each={pinned()}>
          {(item) => (
            <>
              <div style={{ height: `${item.gap * props.rowHeight}px` }} />
              <div
                style={{
                  position: "sticky",
                  top: "0",
                  "z-index": 2,
                  height: `${props.rowHeight}px`,
                }}
              >
                {props.render(item.index)}
              </div>
            </>
          )}
        </For>
        <For each={visible()}>
          {(index) => (
            <div
              style={{
                position: "absolute",
                top: `${index * props.rowHeight}px`,
                left: "0",
                right: "0",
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

function statusLabel(status: ReviewFile["status"]) {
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

function Chevron(props: { expanded?: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
      <path
        d={props.expanded ? "M4 6.25 8 10.25l4-4" : "M6.25 4 10.25 8l-4 4"}
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  )
}

function SectionRow(props: {
  title: string
  count: number
  height: number
  collapsed?: boolean
  onToggle?(): void
}) {
  return (
    <button type="button" class="rb-tree-section-row" style={{ height: `${props.height}px` }} onClick={props.onToggle}>
      <span class="rb-tree-section-caret">
        <Chevron expanded={!props.collapsed} />
      </span>
      <span>{props.title}</span>
      <span class="rb-tree-section-count">{props.count}</span>
    </button>
  )
}

function ViewedCheck(props: {
  state: "checked" | "mixed" | "unchecked"
  label: string
  onToggle(): void
}) {
  return (
    <button
      type="button"
      class={`rb-viewed-check is-${props.state}`}
      role="checkbox"
      aria-checked={props.state === "mixed" ? "mixed" : props.state === "checked"}
      aria-label={props.label}
      title={props.label}
      onClick={(event) => {
        event.stopPropagation()
        props.onToggle()
      }}
    >
      {props.state === "checked" ? "✓" : props.state === "mixed" ? "–" : ""}
    </button>
  )
}

function FlatFiles(props: {
  groups: FileGroup[]
  commentsView?: boolean
  viewed: ReviewViewed
  selected?: string
  density: TreeDensity
  onSelect(path: string): void
  onToggleViewed(path: string): void
  onToggleGroup(key: string): void
  storageKey?: string
}) {
  const height = () => DENSITY[props.density].height
  const [version, setVersion] = createSignal(0)
  createEffect(() => {
    props.viewed
    setVersion((value) => value + 1)
  })
  const rows = createMemo(() => {
    version()
    const result: ({ kind: "section"; group: FileGroup } | { kind: "file"; file: ReviewFile })[] = []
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
      storageKey={props.storageKey}
      sticky={(index) => rows()[index]?.kind === "section"}
      render={(index) => {
        const row = rows()[index]
        if (row.kind === "section")
          return (
            <SectionRow
              title={row.group.title!}
              count={row.group.count!}
              height={height()}
              collapsed={row.group.collapsed}
              onToggle={() => props.onToggleGroup(row.group.key!)}
            />
          )
        const file = row.file
        const viewed = () => props.viewed[file.path] === file.viewedKey
        const path = () => splitPath(file.path)
        return (
          <div
            class={`rb-flat-row ${file.path === props.selected ? "rb-flat-selected" : ""}`}
            onClick={() => props.onSelect(file.path)}
          >
            <Show when={file.patch !== ""}>
              <span class={`rb-status rb-status-${file.status}`}>{statusLabel(file.status)}</span>
            </Show>
            <span class="rb-flat-path" title={file.path}>
              <span class="rb-flat-dir">{path().dir}</span>
              <span class="rb-flat-name">{path().name}</span>
            </span>
            <span class="rb-flat-stats">
              <span class="rb-add">+{file.additions}</span>
              <span class="rb-del">-{file.deletions}</span>
            </span>
            <Show when={!props.commentsView}>
              <ViewedCheck
                state={viewed() ? "checked" : "unchecked"}
                label={viewed() ? "Mark unviewed" : "Mark viewed"}
                onToggle={() => props.onToggleViewed(file.path)}
              />
            </Show>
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
  file?: ReviewFile
  files: ReviewFile[]
  children: TreeNode[]
}

function buildTree(files: ReviewFile[]) {
  const roots: TreeNode[] = []
  const folders = new Map<string, TreeNode>()

  const folder = (path: string, name: string, depth: number, parent: TreeNode[]) => {
    const existing = folders.get(path)
    if (existing) return existing
    const node: TreeNode = { kind: "folder", path, name, depth, files: [], children: [] }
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
        parent.push({ kind: "file", path: file.path, name: part, depth: index, file, files: [file], children: [] })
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
  const collect = (node: TreeNode): ReviewFile[] => {
    if (node.kind === "file") return node.files
    node.files = node.children.flatMap(collect)
    return node.files
  }
  roots.forEach(collect)
  return roots
}

function PathFiles(props: {
  groups: FileGroup[]
  commentsView?: boolean
  viewed: ReviewViewed
  selected?: string
  density: TreeDensity
  ui: ReviewUi
  onSelect(path: string): void
  onToggleViewed(path: string): void
  onSetViewed(paths: string[], viewed: boolean): void
  onToggleGroup(key: string): void
  allFiles: ReviewFile[]
  storageKey?: string
}) {
  const [closed, setClosed] = createSignal<Record<string, boolean>>({})
  const metrics = () => DENSITY[props.density]
  const [version, setVersion] = createSignal(0)
  createEffect(() => {
    props.viewed
    setVersion((value) => value + 1)
  })

  const rows = createMemo(() => {
    version()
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
      storageKey={props.storageKey}
      sticky={(index) => rows()[index]?.kind === "section"}
      render={(index) => {
        const row = rows()[index]
        if (row.kind === "section")
          return (
            <SectionRow
              title={row.group.title!}
              count={row.group.count!}
              height={metrics().height}
              collapsed={row.group.collapsed}
              onToggle={() => props.onToggleGroup(row.group.key!)}
            />
          )
        const node = row.node
        const isFolder = node.kind === "folder"
        const expanded = isFolder && !closed()[node.path]
        const file = node.file
        const viewed = !!file && props.viewed[file.path] === file.viewedKey
        const folderFiles = props.allFiles.filter((item) => item.path.startsWith(node.path))
        const folderViewed = folderFiles.filter((item) => props.viewed[item.path] === item.viewedKey).length
        const folderState =
          folderViewed === 0 ? "unchecked" : folderViewed === folderFiles.length ? "checked" : "mixed"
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
              {isFolder ? <Chevron expanded={expanded} /> : null}
            </button>
            <span class="rb-tree-icon">
              <props.ui.Icon name={isFolder ? "folder" : "file-document"} size="small" />
            </span>
            <span class="rb-tree-name" title={node.path}>
              {node.name}
            </span>
            <Show when={isFolder && !props.commentsView}>
              <ViewedCheck
                state={folderState}
                label={folderState === "checked" ? "Mark folder unviewed" : "Mark folder viewed"}
                onToggle={() =>
                  props.onSetViewed(
                    folderFiles.map((item) => item.path),
                    folderState !== "checked",
                  )
                }
              />
            </Show>
            <Show when={file}>
              <Show when={file!.patch !== ""}>
                <span class={`rb-status rb-status-${file!.status}`}>{statusLabel(file!.status)}</span>
              </Show>
              <Show
                when={file!.patch !== ""}
                fallback={<span class="rb-tree-note">not in diff</span>}
              >
                <span class="rb-flat-stats">
                  <span class="rb-add">+{file!.additions}</span>
                  <span class="rb-del">-{file!.deletions}</span>
                </span>
              </Show>
              <Show when={!props.commentsView}>
                <ViewedCheck
                  state={viewed ? "checked" : "unchecked"}
                  label={viewed ? "Mark unviewed" : "Mark viewed"}
                  onToggle={() => props.onToggleViewed(file!.path)}
                />
              </Show>
            </Show>
          </div>
        )
      }}
    />
  )
}
