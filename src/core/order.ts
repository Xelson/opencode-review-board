import type { ParsedReviewFile, ReviewViewed, TreeView } from "./types"

interface Node {
  kind: "folder" | "file"
  name: string
  file?: ParsedReviewFile
  children: Node[]
}

function build(files: ParsedReviewFile[]) {
  const roots: Node[] = []
  const folders = new Map<string, Node>()
  for (const file of files) {
    const parts = file.path.split("/")
    let siblings = roots
    let prefix = ""
    parts.forEach((part, index) => {
      prefix += `${index === 0 ? "" : "/"}${part}`
      if (index === parts.length - 1) {
        siblings.push({ kind: "file", name: part, file, children: [] })
        return
      }
      let folder = folders.get(prefix)
      if (!folder) {
        folder = { kind: "folder", name: part, children: [] }
        folders.set(prefix, folder)
        siblings.push(folder)
      }
      siblings = folder.children
    })
  }

  const sort = (nodes: Node[]) => {
    nodes.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "folder" ? -1 : 1))
    nodes.forEach((node) => sort(node.children))
  }
  sort(roots)
  return roots
}

function flatten(files: ParsedReviewFile[]) {
  const result: ParsedReviewFile[] = []
  const walk = (nodes: Node[]) => {
    for (const node of nodes) {
      if (node.kind === "file" && node.file) result.push(node.file)
      else walk(node.children)
    }
  }
  walk(build(files))
  return result
}

/**
 * The diff stream follows the file tree exactly: group order first, then the
 * same folder/file ordering the tree uses.
 */
export function orderReviewFiles(
  files: ParsedReviewFile[],
  viewed: ReviewViewed,
  view: TreeView,
  groupViewed: boolean,
) {
  const isViewed = (file: ParsedReviewFile) => viewed[file.path] === file.viewedKey
  const groups = groupViewed
    ? [files.filter(isViewed), files.filter((file) => !isViewed(file))]
    : [files]

  if (view === "flat") return groups.flat()
  return groups.flatMap(flatten)
}
