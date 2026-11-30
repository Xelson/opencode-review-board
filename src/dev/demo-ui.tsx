import { For } from "solid-js"
import { withUi, type IconSize, type ReviewUi } from "../ui/ui"

const icons: Record<string, string[]> = {
  sidebar: ["M4 4h16v16H4z", "M9 4v16"],
  "sidebar-active": ["M4 4h16v16H4z", "M4 4h5v16H4z"],
  "settings-gear": [
    "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z",
    "M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1",
  ],
  "outline-maximize": ["M8 3H5a2 2 0 0 0-2 2v3", "M21 8V5a2 2 0 0 0-2-2h-3", "M3 16v3a2 2 0 0 0 2 2h3", "M16 21h3a2 2 0 0 0 2-2v-3"],
  close: ["M6 6l12 12M18 6 6 18"],
  "outline-eye": ["M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z", "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"],
  "outline-eye-slash": ["M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z", "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M3 3l18 18"],
  checklist: ["M9 6h11M9 12h11M9 18h11", "m3 6 2 2 3-3M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17"],
  "circle-x": ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "m9 9 6 6M15 9l-6 6"],
  folder: ["M3 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"],
  "file-document": ["M6 2h7l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z", "M13 2v5h5M8 13h8M8 17h6"],
  refresh: ["M20 12a8 8 0 1 1-2.3-5.6", "M20 4v5h-5"],
  reload: ["M20 12a8 8 0 1 1-2.3-5.6", "M20 4v5h-5"],
  branch: ["M6 3v12a3 3 0 0 0 3 3h6", "M6 9h6a3 3 0 0 0 3-3V3"],
}

function DemoIcon(props: { name: string; size?: IconSize; class?: string }) {
  const px = () => (props.size === "small" ? 14 : props.size === "large" ? 18 : 16)
  return (
    <svg
      width={px()}
      height={px()}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.6"
      stroke-linecap="round"
      stroke-linejoin="round"
      class={props.class}
      aria-hidden="true"
    >
      <For each={icons[props.name] ?? icons["file-document"]}>{(d) => <path d={d} />}</For>
    </svg>
  )
}

export const demoUi: ReviewUi = withUi({
  Icon: DemoIcon,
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
        <DemoIcon name={props.icon} size={props.size} />
      </button>
    )
  },
  Select(props) {
    const current = () => props.options.find((option) => option.value === props.value)?.label ?? props.placeholder ?? ""
    return (
      <span class={`rb-select-shell ${props.class ?? ""}`}>
        <span class="rb-select-value">
          {current()}
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
        <select
          class="rb-select-native"
          aria-label={props.label}
          value={props.value ?? ""}
          disabled={props.disabled}
          onChange={(event) => props.onChange(event.currentTarget.value as never)}
        >
          {props.placeholder ? <option value="">{props.placeholder}</option> : null}
          <For each={props.options}>{(option) => <option value={option.value}>{option.label}</option>}</For>
        </select>
      </span>
    )
  },
})
