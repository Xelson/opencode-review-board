<div align="center">

# Review Board

**A review-first diff viewer for OpenCode Desktop.**

<img src="docs/images/hero.png" alt="Review Board shown in light and dark themes, split by a diagonal line" width="900" />

<sub>One virtualized stream · viewed state · line conversations · light and dark</sub>

</div>

---

Review Board turns a whole branch into a single reviewable stream. It is built for the
kind of merge request where the file list is long, the diffs are bigger than the screen,
and the review happens over several sessions.

It runs as an OpenCode Desktop plugin: the server side reads Git, stores review state and
exposes agent tools; the UI is a Solid panel that follows the app theme and keyboard model.

## Features

### Reviewed state that keeps up

Mark a file as viewed and it moves into the **Viewed** group at the top, then collapses so
the rest of the stream moves up. A progress bar shows how much of the branch is left. The
viewed key is the new-side blob id, so a file that changes again becomes unviewed on the
next load instead of silently staying “done”. Branch mode folds the working tree into the
diff, so an uncommitted edit changes that key immediately.

<p align="center">
  <img src="docs/images/reviewed.png" alt="Viewed files grouped at the top of the file tree with a progress bar" width="820" />
</p>

### Filter, then act on what you see

The filter searches file paths and shows the match count next to **Files**. Folder
checkboxes are scoped to the active filter: with `test` typed in, marking a folder viewed
only marks the matching files inside it, never the hidden ones.

<p align="center">
  <img src="docs/images/filter.png" alt="File filter with a 3 of 8 match count and filter-aware folder checkboxes" width="820" />
</p>

### Conversations tied to lines

Comments live on the diff line, not in a separate review tab. Threads support replies,
markdown and fenced code blocks, and distinguish you from the agent. Resolving is a normal
user action; an agent can only resolve a thread after an explicit permission prompt. If a
revision pushes a thread's line outside the visible hunks, the thread is pinned to the
nearest file edge and marked **Not in the current diff** instead of disappearing.

<p align="center">
  <img src="docs/images/comments.png" alt="Inline comment thread with a user message, an agent reply and a fenced code block" width="820" />
</p>

### Built for big diffs

The diff stream is one virtualized `CodeView`; only the visible file sections are mounted.
File headers and collapsed items are measured with the same metrics as the custom UI, so
viewed files do not leave phantom gaps in the scroll height. Large stretches of unchanged
lines collapse into a technical hatch pattern with a centered line count.

<p align="center">
  <img src="docs/images/unchanged.png" alt="Collapsed unchanged lines drawn as a diagonal pixel grid with a centered line count" width="820" />
</p>

### Live reload without the loader

The panel watches the checkout. Git-visible edits reload the diff snapshot in the
background; `.gitignore` rules are left to Git, so dependency and build output do not
wake the review. A viewed file whose blob changed becomes unviewed on that reload, and
commits refresh branch mode too. Existing content stays on screen while the new snapshot
is fetched.

### Fullscreen, themes, and a compact tree

The board can open as a fullscreen dialog with its own scroll position, so the panel and
the fullscreen view do not fight over where you were. Tree density, flat mode, viewed
grouping and line wrapping are in the settings popover; light and dark follow the host app.

<p align="center">
  <img src="docs/images/settings.png" alt="Review settings popover with tree, density, grouping and wrapping options" width="820" />
</p>

## Install

Requires OpenCode Desktop 2.6.1 or newer (the native Rune desktop with Psychoscript GUI
plugins). The GUI part is plain CommonJS loaded straight from `gui/plugin.toml`; there is nothing
to build.

```bash
git clone https://github.com/Xelson/opencode-review-board.git
cd opencode-review-board
npm install
```

Add the checkout to your global `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/opencode-review-board"]
}
```

Then open **Review board** from the session panel menu or run **Review board: Open review**
from the command palette. The first run asks to enable the plugin once (`server-write` is the
only capability it requests: the panel talks to its own server part through RPC). The panel
follows the current session's repository.

## Agent tools

The plugin registers a `review` tool namespace. Agents use it to read the review before
touching reviewed code and to answer comments in place.

| Tool | Purpose |
| --- | --- |
| `review.pending` | List open review threads for the current repository. |
| `review.comment` | Add a line comment so the user sees it in the board. |
| `review.reply` | Reply to an existing thread as the agent. |
| `review.resolve` | Resolve a thread. Requires an explicit user permission prompt. |

Open threads are also injected into the session context, so an agent sees unresolved
review feedback without having to call a tool first.

## Diff modes

- **Working tree** — only uncommitted changes: `git diff HEAD` plus untracked text files up to 2 MB.
- **Branch changes** — the branch with the working tree folded in: `git diff $(git merge-base <base>)` plus untracked files. Committed and uncommitted changes are both visible.
- **Commented files** — the branch diff narrowed to the files that have review comments. The
  tree splits them into **Unresolved** and **Resolved** sections, the stream lists unresolved
  files first and tags each header with its state, and every viewed affordance is hidden.
  Comments from both the branch and the working-tree reviews are included; a file whose diff
  has disappeared is still listed and shows its threads on their own.

Branch mode defaults to `origin/HEAD`. The base menu lists the default branch first, then the
branches whose commits are already contained in this branch (nearest first), and puts unrelated
remote branches after a divider. That order is inferred from local refs — the panel does not
read the merge request target from GitLab — so the default branch is used unless you pick
another base. The choice is remembered per checkout, and is dropped if the branch disappears or
is the branch's own remote.

## How the GUI works

The shipping panel is a native OpenCode Desktop (Psychoscript) plugin in `gui/`: the window
half renders normally with `ui.*` nodes, the diff stream and file tree are `ui.virtualList`
row lists, and syntax highlighting is tokenized on the server (the same `@pierre/diffs` /
Shiki highlighter used before) and drawn with `ui.rich`. The server half in `src/server` stays
TypeScript: it owns the review state, agent tools, the session hook, the RPC contract and now
the tokenizer.

## Development

The original Solid UI is still kept as a standalone harness for quick visual checks of the
review logic (it is not what ships):

```bash
npm install
npm run dev
```

Open <http://127.0.0.1:5178>. Pass `?repo=/absolute/path/to/repo&mode=branch` to review
another checkout. The dev bar has a light/dark toggle for theme checks.

```bash
npm run typecheck   # TypeScript (server, core, dev harness)
npm run check:gui   # gui/*.js against the Psychoscript contract types
npm test            # row-model tests and a smoke render of the panel with a mock host
```

```text
gui/        native OpenCode Desktop plugin: plugin.toml, init.js (window half), panel/view/model/settings JS, icons
src/
  core/     shared types, patch parsing, viewed/diff helpers, tree order
  server/   OpenCode server plugin: git data, storage, RPC, agent tools, syntax tokens
  rpc.ts    typed RPC contract shared by server and GUI
  ui/, dev/ legacy Solid harness kept for the standalone dev server
```

## Limitations

- Comments live in the plugin store; GitLab discussion sync is a separate integration.
- The diff is unified only; split view is not implemented.
- The native panel needs OpenCode Desktop 2.6.1+; the server part (agent tools, comments)
  keeps working on older releases, but the panel itself is the new Psychoscript one.
