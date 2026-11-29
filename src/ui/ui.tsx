import type { Component, JSX } from "solid-js"

export type IconSize = "small" | "normal" | "large"
export type ButtonVariant = "neutral" | "contrast" | "submit" | "ghost" | "ghost-muted" | "danger"

export interface ReviewUi {
  Icon(props: { name: string; size?: IconSize; class?: string }): JSX.Element
  Button(props: {
    children: JSX.Element
    onClick?: (event: MouseEvent) => void
    variant?: ButtonVariant
    size?: "small" | "normal" | "large"
    icon?: string
    disabled?: boolean
    busy?: boolean
    type?: "button" | "submit"
    class?: string
  }): JSX.Element
  IconButton(props: {
    icon: string
    label: string
    onClick?: (event: MouseEvent) => void
    variant?: "neutral" | "ghost" | "ghost-muted"
    size?: "small" | "normal" | "large"
    disabled?: boolean
    pressed?: boolean
    busy?: boolean
    class?: string
  }): JSX.Element
  Tooltip(props: {
    value: JSX.Element
    keys?: readonly string[]
    placement?: "top" | "bottom" | "left" | "right"
    children: JSX.Element
  }): JSX.Element
  Switch(props: {
    checked: boolean
    onChange: (checked: boolean) => void
    label: string
    hideLabel?: boolean
    description?: string
    disabled?: boolean
  }): JSX.Element
  Select<T extends string = string>(props: {
    options: readonly { value: T; label: string }[]
    value: T | undefined
    onChange: (value: T) => void
    label: string
    placeholder?: string
    disabled?: boolean
    class?: string
  }): JSX.Element
  TextInput(props: {
    value: string
    onInput: (value: string) => void
    label: string
    placeholder?: string
    onSubmit?: (value: string) => void
    type?: "text" | "password" | "search" | "url"
    size?: "normal" | "large"
    disabled?: boolean
    autofocus?: boolean
    class?: string
  }): JSX.Element
  Loader(props: { size?: "small" | "normal" | "large"; class?: string }): JSX.Element
}

const glyphs: Record<string, string> = {
  check: "✓",
  "circle-check": "✓",
  "circle-x": "×",
  x: "×",
  comment: "💬",
  comments: "💬",
  settings: "⚙",
  "settings-gear": "⚙",
  checklist: "☑",
  "outline-eye": "◉",
  "outline-eye-slash": "○",
  "file-document": "▤",
  "bullet-list": "☷",
  "file-tree": "⌘",
  "text-wrap": "¶",
  close: "×",
  refresh: "↻",
  reload: "↻",
  eye: "◉",
  "eye-off": "○",
  list: "☷",
  tree: "⌘",
  file: "▤",
  folder: "▸",
  "chevron-right": "›",
  "chevron-down": "⌄",
  send: "↑",
  branch: "⑂",
  plus: "+",
  minus: "−",
}

export const fallbackUi: ReviewUi = {
  Icon(props) {
    return (
      <span class={`rb-icon rb-icon-${props.size ?? "normal"} ${props.class ?? ""}`} aria-hidden="true">
        {glyphs[props.name] ?? "•"}
      </span>
    )
  },
  Button(props) {
    return (
      <button
        type={props.type ?? "button"}
        class={`rb-btn rb-btn-${props.variant ?? "neutral"} rb-btn-${props.size ?? "normal"} ${props.class ?? ""}`}
        disabled={props.disabled || props.busy}
        onClick={(event) => props.onClick?.(event)}
      >
        {props.icon ? <span class="rb-btn-icon">{glyphs[props.icon] ?? "•"}</span> : null}
        {props.children}
      </button>
    )
  },
  IconButton(props) {
    return (
      <button
        type="button"
        class={`rb-icon-btn rb-icon-btn-${props.variant ?? "ghost-muted"} rb-icon-btn-${props.size ?? "normal"} ${props.class ?? ""}`}
        aria-label={props.label}
        title={props.label}
        aria-pressed={props.pressed}
        disabled={props.disabled || props.busy}
        onClick={(event) => props.onClick?.(event)}
      >
        {glyphs[props.icon] ?? "•"}
      </button>
    )
  },
  Tooltip(props) {
    return <span title={typeof props.value === "string" ? props.value : undefined}>{props.children}</span>
  },
  Switch(props) {
    return (
      <label class="rb-switch">
        <input
          type="checkbox"
          checked={props.checked}
          disabled={props.disabled}
          aria-label={props.label}
          onChange={(event) => props.onChange(event.currentTarget.checked)}
        />
        {props.hideLabel ? null : <span>{props.label}</span>}
      </label>
    )
  },
  Select(props) {
    return (
      <select
        class={`rb-select ${props.class ?? ""}`}
        aria-label={props.label}
        value={props.value ?? ""}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.value as never)}
      >
        {props.placeholder ? <option value="">{props.placeholder}</option> : null}
        {props.options.map((option) => (
          <option value={option.value}>{option.label}</option>
        ))}
      </select>
    )
  },
  TextInput(props) {
    return (
      <input
        class={`rb-input ${props.class ?? ""}`}
        type={props.type ?? "text"}
        value={props.value}
        placeholder={props.placeholder}
        disabled={props.disabled}
        autofocus={props.autofocus}
        aria-label={props.label}
        onInput={(event) => props.onInput(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) props.onSubmit?.(event.currentTarget.value)
        }}
      />
    )
  },
  Loader(props) {
    const size = props.size ?? "normal"
    return <span class={`rb-spinner rb-spinner-${size} ${props.class ?? ""}`} aria-label="Loading" />
  },
}

export function withUi(ui?: Partial<ReviewUi> | undefined): ReviewUi {
  return { ...fallbackUi, ...ui }
}

export type ReviewComponent = Component<Record<string, never>>
