import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { readFile, stat } from "node:fs/promises"
import { promisify } from "node:util"
import { resolve } from "node:path"
import type { DiffMode, FileStatus, ReviewFile, ReviewSnapshot } from "../core/types"

const exec = promisify(execFile)

const DIFF_ARGS = [
  "--no-color",
  "--no-ext-diff",
  "--find-renames",
  "--unified=3",
  "--src-prefix=a/",
  "--dst-prefix=b/",
]

export async function git(cwd: string, args: string[]) {
  const result = await exec("git", args, {
    cwd,
    maxBuffer: 256 * 1024 * 1024,
    encoding: "utf8",
  })
  return result.stdout
}

function gitBlobHashData(data: string | Buffer) {
  const buffer = typeof data === "string" ? Buffer.from(data) : data
  return createHash("sha1")
    .update(`blob ${buffer.length}\0`)
    .update(buffer)
    .digest("hex")
}

function gitBlobHash(text: string) {
  return gitBlobHashData(text)
}

/**
 * Tracked paths whose working-tree content differs from HEAD. In branch mode the
 * diff itself is committed, but an agent may edit those same files before the next
 * commit; the content hash keeps viewed marks honest until the working tree matches.
 */
async function workingDirty(repo: string) {
  const output = await git(repo, ["status", "--porcelain", "-z", "--untracked-files=no"])
  const tokens = output.split("\0").filter(Boolean)
  const result = new Map<string, string>()

  for (let index = 0; index < tokens.length; index++) {
    const entry = tokens[index]
    const path = entry.slice(3)
    if (path) {
      let hash = "dirty"
      try {
        hash = gitBlobHashData(await readFile(resolve(repo, path)))
      } catch {
        hash = "deleted"
      }
      result.set(path, hash)
    }
    if (entry[0] === "R" || entry[0] === "C") index++
  }

  return result
}

export async function resolveRepo(input?: string) {
  const repo = resolve(input || process.cwd())
  try {
    const root = (await git(repo, ["rev-parse", "--show-toplevel"])).trim()
    return root
  } catch {
    throw new Error(`Not a git repository: ${repo}`)
  }
}

export async function defaultBase(repo: string) {
  try {
    const symbolic = (await git(repo, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"])).trim()
    if (symbolic.startsWith("refs/remotes/")) return symbolic.slice("refs/remotes/".length)
  } catch {}

  for (const candidate of ["origin/main", "origin/master", "main", "master"]) {
    try {
      await git(repo, ["rev-parse", "--verify", candidate])
      return candidate
    } catch {}
  }

  return "HEAD~1"
}

function unquote(value: string) {
  if (value.startsWith('"') && value.endsWith('"')) {
    return value
      .slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\t/g, "\t")
      .replace(/\\n/g, "\n")
      .replace(/\\\\/g, "\\")
  }
  return value
}

function stripPrefix(value: string | undefined, prefix: "a/" | "b/") {
  if (!value || value === "/dev/null") return undefined
  const path = unquote(value).trim()
  return path.startsWith(prefix) ? path.slice(prefix.length) : path
}

function headerPath(patch: string) {
  const lines = patch.split("\n")
  let from: string | undefined
  let to: string | undefined
  let renameTo: string | undefined

  for (const line of lines) {
    if (line.startsWith("rename to ")) renameTo = unquote(line.slice("rename to ".length))
    if (line.startsWith("--- ")) from = stripPrefix(line.slice(4), "a/")
    if (line.startsWith("+++ ")) to = stripPrefix(line.slice(4), "b/")
    if (line.startsWith("diff --git ")) {
      const match = /^diff --git ("?a\/[^\t ]*"?|\S+) ("?b\/[^\t ]*"?|\S+)/.exec(line)
      if (match) {
        from ??= stripPrefix(match[1], "a/")
        to ??= stripPrefix(match[2], "b/")
      }
    }
  }

  return { from, to: renameTo ?? to, path: renameTo ?? to ?? from }
}

function fileStatus(patch: string): FileStatus {
  if (/^new file mode /m.test(patch) || /^--- \/dev\/null$/m.test(patch)) return "added"
  if (/^deleted file mode /m.test(patch) || /^\+\+\+ \/dev\/null$/m.test(patch)) return "deleted"
  if (/^rename from /m.test(patch) || /^rename to /m.test(patch)) return "renamed"
  return "modified"
}

function countLines(patch: string) {
  let additions = 0
  let deletions = 0
  let inHunk = false

  for (const line of patch.split("\n")) {
    if (line.startsWith("@@ ")) {
      inHunk = true
      continue
    }
    if (!inHunk) continue
    if (line.startsWith("+") && !line.startsWith("+++")) additions++
    else if (line.startsWith("-") && !line.startsWith("---")) deletions++
  }

  return { additions, deletions }
}

function viewedKey(patch: string) {
  const index = /^index ([0-9a-f]{7,40})\.\.([0-9a-f]{7,40})/m.exec(patch)
  const next = index?.[2]
  if (next && !/^0+$/.test(next)) return next
  return createHash("sha256").update(patch).digest("hex")
}

function splitPatch(patch: string) {
  return patch
    .split(/(?=^diff --git )/m)
    .map((part) => (part.endsWith("\n") ? part.replace(/\n+$/, "\n") : `${part}\n`))
    .filter((part) => part.trimStart().startsWith("diff --git "))
}

function parseFile(patch: string): ReviewFile | undefined {
  const header = headerPath(patch)
  if (!header.path) return
  const { additions, deletions } = countLines(patch)
  return {
    id: header.path,
    path: header.path,
    ...(header.from && header.from !== header.path ? { prevPath: header.from } : {}),
    status: fileStatus(patch),
    additions,
    deletions,
    patch,
    viewedKey: viewedKey(patch),
  }
}

async function untrackedPatches(repo: string) {
  const out = await git(repo, ["ls-files", "--others", "--exclude-standard", "-z"])
  const paths = out.split("\0").filter(Boolean)
  const patches: string[] = []

  for (const path of paths) {
    const absolute = resolve(repo, path)
    try {
      const info = await stat(absolute)
      if (!info.isFile() || info.size > 2 * 1024 * 1024) continue
      const buffer = await readFile(absolute)
      if (buffer.includes(0)) continue
      const text = buffer.toString("utf8")
      if (!text) continue
      const lines = text.split("\n")
      if (lines.at(-1) === "") lines.pop()
      const hash = gitBlobHash(text)
      const body = lines.map((line) => `+${line}`).join("\n")
      patches.push(
        [
          `diff --git a/${path} b/${path}`,
          `new file mode 100644`,
          `index 0000000..${hash}`,
          `--- /dev/null`,
          `+++ b/${path}`,
          `@@ -0,0 +1,${lines.length} @@`,
          body,
        ].join("\n"),
      )
    } catch {}
  }

  return patches
}

async function baseOptions(repo: string) {
  try {
    const out = await git(repo, ["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin"])
    return out
      .split("\n")
      .map((ref) => ref.trim())
      .filter((ref) => ref && ref !== "origin/HEAD")
      .sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}

export async function loadReview(input: {
  repo?: string
  mode?: DiffMode
  base?: string
}): Promise<ReviewSnapshot> {
  const repo = await resolveRepo(input.repo)
  const mode: DiffMode = input.mode === "branch" ? "branch" : "working"
  const head = (await git(repo, ["rev-parse", "HEAD"])).trim()

  let base = head
  let patch = ""
  let baseRef: string | undefined
  let options: string[] | undefined

  if (mode === "branch") {
    baseRef = input.base?.trim() || (await defaultBase(repo))
    base = (await git(repo, ["merge-base", baseRef, "HEAD"])).trim()
    options = await baseOptions(repo)
    if (baseRef && !options.includes(baseRef)) options = [baseRef, ...options]
    patch = await git(repo, ["diff", ...DIFF_ARGS, `${base}...HEAD`])
  } else {
    patch = await git(repo, ["diff", ...DIFF_ARGS, "HEAD"])
    const untracked = await untrackedPatches(repo)
    patch = [patch, ...untracked].filter(Boolean).join("\n")
  }

  const files = splitPatch(patch)
    .map(parseFile)
    .filter((file): file is ReviewFile => !!file)
    .sort((a, b) => a.path.localeCompare(b.path))

  if (mode === "branch") {
    try {
      const dirty = await workingDirty(repo)
      for (const file of files) {
        const suffix = dirty.get(file.path)
        if (suffix) file.viewedKey = `${file.viewedKey}:${suffix}`
      }
    } catch {}
  }

  return {
    id: `${repo}:${mode}`,
    mode,
    repo,
    base,
    head: mode === "working" ? "WORKTREE" : head,
    ...(baseRef ? { baseRef } : {}),
    ...(options ? { baseOptions: options } : {}),
    files,
  }
}
