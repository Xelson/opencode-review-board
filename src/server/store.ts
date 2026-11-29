import { DEFAULT_SETTINGS, type ReviewSettings, type ReviewThread, type ReviewViewed } from "../core/types"

export interface KeyValueStore {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
}

export interface ReviewState {
  threads: ReviewThread[]
  viewed: ReviewViewed
  settings: ReviewSettings
}

export function emptyState(): ReviewState {
  return { threads: [], viewed: {}, settings: { ...DEFAULT_SETTINGS } }
}

export function stateKey(reviewID: string) {
  return `review-board/state/${reviewID}`
}

export async function loadState(store: KeyValueStore, reviewID: string): Promise<ReviewState> {
  const value = await store.get(stateKey(reviewID))
  if (!value || typeof value !== "object") return emptyState()
  const raw = value as Partial<ReviewState>
  return {
    threads: Array.isArray(raw.threads) ? raw.threads : [],
    viewed: raw.viewed && typeof raw.viewed === "object" ? raw.viewed : {},
    settings: { ...DEFAULT_SETTINGS, ...(raw.settings ?? {}) },
  }
}

export async function saveState(store: KeyValueStore, reviewID: string, state: ReviewState) {
  await store.set(stateKey(reviewID), state)
}

export async function mutateState(
  store: KeyValueStore,
  reviewID: string,
  mutate: (state: ReviewState) => ReviewState | void,
) {
  const state = await loadState(store, reviewID)
  const next = mutate(state) ?? state
  await saveState(store, reviewID, next)
  return next
}

export function formatThread(thread: ReviewThread) {
  const messages = thread.messages
    .map((message) => `  [${message.author}] ${message.text}`)
    .join("\n")
  return `- ${thread.id} ${thread.file}:${thread.line} (${thread.side}) [${thread.status}]\n${messages}`
}
