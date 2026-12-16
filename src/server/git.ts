import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { readFile, stat } from "node:fs/promises"
import { promisify } from "node:util"
import { resolve } from "node:path"
import type { DiffMode, FileStatus, ReviewBaseOption, ReviewFile, ReviewSnapshot } from "../core/types"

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
  // Keep patches in UTF-8: with the default core.quotePath git turns every non-ASCII byte of
  // a path into \NNN, so a file called "Кухня.ts" arrives as \320\232\321\203...
  const result = await exec("git", ["-c", "core.quotePath=false", ...args], {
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

const ESCAPES: Record<string, string> = {
  a: "\x07",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
  "\\": "\\",
  '"': '"',
}

/**
 * Decode git's C-style quoted paths. Octal escapes are byte sequences, not code points, so they
 * are collected as bytes and decoded as UTF-8 once.
 */
function unquote(value: string) {
  if (!value.startsWith('"') || !value.endsWith('"')) return value
  const body = value.slice(1, -1)
  const bytes: number[] = []
  for (let index = 0; index < body.length; index++) {
    const char = body[index]
    if (char !== "\\") {
      bytes.push(...Buffer.from(char, "utf8"))
      continue
    }
    const next = body[++index]
    if (next === undefined) break
    if (Object.hasOwn(ESCAPES, next)) {
      bytes.push(...Buffer.from(ESCAPES[next], "utf8"))
      continue
    }
    if (next >= "0" && next <= "7") {
      let octal = next
      while (octal.length < 3 && body[index + 1] >= "0" && body[index + 1] <= "7") octal += body[++index]
      bytes.push(parseInt(octal, 8))
      continue
    }
    bytes.push(...Buffer.from(next, "utf8"))
  }
  return Buffer.from(bytes).toString("utf8")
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

const baseOptionsCache = new Map<string, ReviewBaseOption[]>()

async function currentBranch(repo: string) {
  try {
    return (await git(repo, ["symbolic-ref", "--quiet", "--short", "HEAD"])).trim() || undefined
  } catch {
    return undefined
  }
}

async function refExists(repo: string, ref: string) {
  try {
    await git(repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])
    return true
  } catch {
    return false
  }
}

function selfRefFor(branch: string | undefined) {
  return branch && branch !== "HEAD" ? `origin/${branch}` : undefined
}

async function baseOptions(repo: string, head: string, defaultRef: string, selfRef: string | undefined) {
  let refs: string[] = []
  let refsKey = ""
  try {
    refsKey = await git(repo, ["for-each-ref", "--format=%(refname) %(objectname)", "refs/remotes/origin"])
    refs = refsKey
      .split("\n")
      .map((line) => line.slice(0, line.indexOf(" ")))
      .filter((ref) => ref.startsWith("refs/remotes/origin/"))
      .map((ref) => ref.slice("refs/remotes/".length))
      .filter((ref) => ref !== "origin/HEAD")
  } catch {}

  let defaultTip = ""
  try {
    defaultTip = (await git(repo, ["rev-parse", "--verify", defaultRef])).trim()
  } catch {}

  const key = `${repo}:${head}:${defaultRef}:${defaultTip}:${selfRef ?? ""}:${refsKey}`
  const cached = baseOptionsCache.get(key)
  if (cached) return cached

  const unique = [...new Set([defaultRef, ...refs])].filter(Boolean)
  const infos: { ref: string; ahead: number; behind: number }[] = []

  for (const ref of unique) {
    try {
      const counts = (await git(repo, ["rev-list", "--count", "--left-right", `${ref}...HEAD`]))
        .trim()
        .split(/\s+/)
        .map(Number)
      infos.push({ ref, behind: counts[0] ?? 0, ahead: counts[1] ?? 0 })
    } catch {}
  }

  // A ref whose tip is HEAD itself is the same commit, not a parent.
  const contained = infos
    .filter((info) => info.ref !== defaultRef && info.ref !== selfRef && info.behind === 0 && info.ahead > 0)
    .sort((a, b) => a.ahead - b.ahead)

  const parents: typeof contained = []
  if (contained.length) {
    parents.push(contained[0])
    let current = contained[0]

    while (true) {
      let next: (typeof contained)[number] | undefined
      for (const candidate of contained) {
        if (parents.includes(candidate) || candidate.ahead <= current.ahead) continue
        try {
          await git(repo, ["merge-base", "--is-ancestor", candidate.ref, current.ref])
          next = candidate
          break
        } catch {}
      }
      if (!next) break
      parents.push(next)
      current = next
    }
  }

  const parentRefs = new Set(parents.map((parent) => parent.ref))
  const options: ReviewBaseOption[] = [{ ref: defaultRef, group: "default" }]

  // The chain is inferred from local refs only: it says which branches are already contained
  // in this one, not which branch the merge request targets (that lives in GitLab).
  for (const parent of parents) options.push({ ref: parent.ref, group: "parent" })

  for (const info of infos
    .filter(
      (info) =>
        info.ref !== defaultRef &&
        info.ref !== selfRef &&
        !(info.ahead === 0 && info.behind === 0) &&
        !parentRefs.has(info.ref),
    )
    .sort((a, b) => a.ref.localeCompare(b.ref))) {
    options.push({ ref: info.ref, group: "other" })
  }

  baseOptionsCache.set(key, options)
  while (baseOptionsCache.size > 8) {
    const oldest = baseOptionsCache.keys().next().value
    if (oldest === undefined) break
    baseOptionsCache.delete(oldest)
  }
  return options
}

export async function loadReview(input: {
  repo?: string
  mode?: DiffMode
  base?: string
}): Promise<ReviewSnapshot> {
  const repo = await resolveRepo(input.repo)
  // "comments" is a presentation of the branch diff, not a git mode of its own.
  const mode: DiffMode = input.mode === "working" ? "working" : "branch"
  const head = (await git(repo, ["rev-parse", "HEAD"])).trim()

  let base = head
  let patch = ""
  let baseRef: string | undefined
  let options: ReviewBaseOption[] | undefined
  let dirty = false

  if (mode === "branch") {
    const defaultRef = await defaultBase(repo)
    const selfRef = selfRefFor(await currentBranch(repo))
    const requested = input.base?.trim()
    // A remembered base can go stale (deleted branch) or point at the branch's own remote,
    // which would give an empty diff. Fall back to the default instead of honouring it.
    baseRef = requested && requested !== selfRef && (await refExists(repo, requested)) ? requested : defaultRef
    base = (await git(repo, ["merge-base", baseRef, "HEAD"])).trim()
    options = await baseOptions(repo, head, defaultRef, selfRef)
    if (baseRef && !options.some((option) => option.ref === baseRef)) {
      const index = options.findIndex((option) => option.group === "other")
      const item: ReviewBaseOption = { ref: baseRef, group: "other" }
      options = index < 0 ? [...options, item] : [...options.slice(0, index), item, ...options.slice(index)]
    }
    patch = await git(repo, ["diff", ...DIFF_ARGS, base])
    const untracked = await untrackedPatches(repo)
    patch = [patch, ...untracked].filter(Boolean).join("\n")
    dirty = !!(await git(repo, ["status", "--porcelain"]))
  } else {
    patch = await git(repo, ["diff", ...DIFF_ARGS, "HEAD"])
    const untracked = await untrackedPatches(repo)
    patch = [patch, ...untracked].filter(Boolean).join("\n")
  }

  const files = splitPatch(patch)
    .map(parseFile)
    .filter((file): file is ReviewFile => !!file)
    .sort((a, b) => a.path.localeCompare(b.path))

  return {
    id: `${repo}:${mode}`,
    mode,
    repo,
    base,
    head: mode === "working" ? "WORKTREE" : head,
    ...(baseRef ? { baseRef } : {}),
    ...(baseRef ? { dirty } : {}),
    ...(options ? { baseOptions: options } : {}),
    files,
  }
}
