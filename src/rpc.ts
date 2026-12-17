import { Rpc } from "@opencode/plugin/rpc"

const object = { type: "object", additionalProperties: true } as const
const empty = { type: "object", properties: {}, additionalProperties: false } as const
const string = { type: "string" } as const
const number = { type: "number" } as const
const boolean = { type: "boolean" } as const

const mode = { type: "string", enum: ["working", "branch", "comments"] } as const
const side = { type: "string", enum: ["additions", "deletions"] } as const
const author = { type: "string", enum: ["user", "agent"] } as const

export const ReviewRpc = Rpc.define({
  id: "review-board",
  methods: {
    load: {
      input: {
        type: "object",
        properties: { repo: string, mode, base: string },
        additionalProperties: false,
      },
      output: object,
    },
    state: {
      input: {
        type: "object",
        properties: { reviewID: string },
        required: ["reviewID"],
        additionalProperties: false,
      },
      output: object,
    },
    tokens: {
      input: {
        type: "object",
        properties: {
          repo: string,
          mode,
          base: string,
          path: string,
          theme: { type: "string", enum: ["dark", "light"] },
        },
        required: ["repo", "mode", "path", "theme"],
        additionalProperties: false,
      },
      output: object,
    },
    viewedSet: {
      input: {
        type: "object",
        properties: { reviewID: string, path: string, key: string, viewed: boolean },
        required: ["reviewID", "path", "key", "viewed"],
        additionalProperties: false,
      },
      output: object,
    },
    viewedSetMany: {
      input: {
        type: "object",
        properties: { reviewID: string, viewed: { type: "object", additionalProperties: true } },
        required: ["reviewID", "viewed"],
        additionalProperties: false,
      },
      output: object,
    },
    threadCreate: {
      input: {
        type: "object",
        properties: {
          reviewID: string,
          file: string,
          side,
          line: number,
          text: string,
          viewedKey: string,
          lineText: string,
          author,
        },
        required: ["reviewID", "file", "side", "line", "text", "viewedKey"],
        additionalProperties: false,
      },
      output: object,
    },
    threadReply: {
      input: {
        type: "object",
        properties: { reviewID: string, threadID: string, text: string, author },
        required: ["reviewID", "threadID", "text"],
        additionalProperties: false,
      },
      output: object,
    },
    threadResolve: {
      input: {
        type: "object",
        properties: { reviewID: string, threadID: string, by: author, note: string },
        required: ["reviewID", "threadID"],
        additionalProperties: false,
      },
      output: object,
    },
    threadReopen: {
      input: {
        type: "object",
        properties: { reviewID: string, threadID: string },
        required: ["reviewID", "threadID"],
        additionalProperties: false,
      },
      output: object,
    },
    threadDelete: {
      input: {
        type: "object",
        properties: { reviewID: string, threadID: string },
        required: ["reviewID", "threadID"],
        additionalProperties: false,
      },
      output: object,
    },
    settingsSet: {
      input: {
        type: "object",
        properties: { reviewID: string, settings: object },
        required: ["reviewID", "settings"],
        additionalProperties: false,
      },
      output: object,
    },
  },
  events: {
    changed: {
      schema: {
        type: "object",
        properties: { reviewID: string, files: boolean },
        required: ["reviewID"],
        additionalProperties: false,
      },
    },
  },
})

export type ReviewRpc = typeof ReviewRpc
export type ReviewMode = "working" | "branch" | "comments"
export type ReviewSide = "additions" | "deletions"
export type ReviewAuthor = "user" | "agent"
