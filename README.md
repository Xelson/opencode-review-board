# Review Board for OpenCode

A virtualized review board for OpenCode Desktop. It renders a whole branch (or
working tree) as one vertical diff stream, with a file tree, viewed state and
line conversations that agents can read and answer.

## What it does

- One virtualized diff stream for any number of changed files.
- Vertical (unified) diffs only.
- `Viewed` per file, keyed by the new-side content id. A changed file becomes
  unviewed automatically.
- Marking a file viewed collapses it. Every file header also has its own
  collapse control.
- Line comments, replies and resolved/stale state. Comments are persisted in
  the OpenCode plugin store.
- Agents see open comments through the `review.pending` tool and a session
  context hook. Agents can add comments and reply. `review.resolve` asks the
  user for explicit permission before it closes a thread.
- File tree with compact density, `viewed` grouping and a flat VS Code-like
  mode.
- Diff mode: working tree or branch changes.
- Light/dark follows the app theme.

## Development outside OpenCode

The UI is a standalone Solid app. The dev server also serves a small git-backed
API, so the same components can be tested in a normal browser without launching
OpenCode.

```bash
npm install
npm run dev
```

Set a repository in `.env.local`:

```dotenv
REVIEW_REPO=/absolute/path/to/repo
VITE_REVIEW_REPO=/absolute/path/to/repo
```

Then open <http://127.0.0.1:5178>. Use `?repo=/path/to/repo` to point a single
tab at another checkout. The dev bar has a light/dark toggle for theme checks.

## OpenCode plugin

Build the GUI bundle:

```bash
npm run build:gui
```

Add the local directory to the global `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/opencode-review-board"]
}
```

The server entry is `src/server/index.ts`; the GUI entry is the built
`dist/gui-experimental.cjs`.

## Layout

```text
src/
  core/        shared types, patch parsing, viewed/diff helpers
  server/      OpenCode server plugin: git data, storage, RPC, agent tools
  gui/         OpenCode GUI panel and settings page
  ui/          Solid UI: review board, tree, diff stream, thread renderer
  dev/         standalone Vite app and git API
  rpc.ts       typed RPC contract shared by server and GUI
```

## Notes

- The diff itself uses `@pierre/diffs` `CodeView`; syntax highlighting runs in
  an inline worker so the main thread stays responsive.
- Large or generated diffs (lock files, patches over ~24k characters) render
  as plain text to avoid expensive highlighting.
- The plugin bundle is one self-contained CJS file; rebuild it after UI
  changes: `npm run build:gui`.
