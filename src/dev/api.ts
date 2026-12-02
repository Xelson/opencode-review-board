import type { Connect } from "vite"
import { loadReview } from "../server/git"
import type { DiffMode } from "../core/types"

export function reviewApi(req: Connect.IncomingMessage, res: import("node:http").ServerResponse, next: Connect.NextFunction) {
  const url = new URL(req.url ?? "/", "http://localhost")
  if (url.pathname !== "/api/review") return next()

  const repo = url.searchParams.get("repo") || process.env.REVIEW_REPO || process.cwd()
  const mode = (url.searchParams.get("mode") || "branch") as DiffMode
  const base = url.searchParams.get("base") || undefined

  loadReview({ repo, mode, base })
    .then((snapshot) => {
      res.statusCode = 200
      res.setHeader("content-type", "application/json; charset=utf-8")
      res.setHeader("cache-control", "no-store")
      res.end(JSON.stringify(snapshot))
    })
    .catch((error: unknown) => {
      res.statusCode = 500
      res.setHeader("content-type", "application/json; charset=utf-8")
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
    })
}
