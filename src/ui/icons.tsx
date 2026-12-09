// Icons from Gravity UI (https://github.com/gravity-ui/icons, MIT License, Copyright (c) 2022 YANDEX LLC),
// copied as paths so the UI keeps no icon dependency. They are drawn on a 16px grid as filled
// shapes, so at 16px they sit on whole pixels and stay sharp.

function Icon(props: { children: any; class?: string }) {
  return (
    <svg class={props.class ? `icon ${props.class}` : "icon"} width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      {props.children}
    </svg>
  );
}

/** One Gravity UI icon drawn as a single even-odd path. */
const glyph = (d: string) => (props?: { class?: string }) => (
  <Icon class={props?.class}>
    <path fill-rule="evenodd" clip-rule="evenodd" d={d} />
  </Icon>
);

/** Gravity UI `xmark`: closes a dialog. */
export const XmarkIcon = glyph(
  "M3.47 3.47a.75.75 0 0 1 1.06 0L8 6.94l3.47-3.47a.75.75 0 1 1 1.06 1.06L9.06 8l3.47 3.47a.75.75 0 1 1-1.06 1.06L8 9.06l-3.47 3.47a.75.75 0 0 1-1.06-1.06L6.94 8L3.47 4.53a.75.75 0 0 1 0-1.06",
);

/** Gravity UI `layout-header` and `layout-columns`: the diff in one column (unified) or two (split). */
export const UnifiedIcon = glyph(
  "M4 3.5h8A1.5 1.5 0 0 1 13.5 5v.5h-11V5A1.5 1.5 0 0 1 4 3.5M2.5 7v4A1.5 1.5 0 0 0 4 12.5h8a1.5 1.5 0 0 0 1.5-1.5V7zM1 5a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3z",
);
export const SplitIcon = glyph(
  "M8.75 3.5H12A1.5 1.5 0 0 1 13.5 5v6a1.5 1.5 0 0 1-1.5 1.5H8.75zm-1.5 0H4A1.5 1.5 0 0 0 2.5 5v6A1.5 1.5 0 0 0 4 12.5h3.25zM1 5a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3z",
);

/** Gravity UI `plus`: a comment on a line of code. */
export const PlusIcon = glyph(
  "M8 1.75a.75.75 0 0 1 .75.75v4.75h4.75a.75.75 0 0 1 0 1.5H8.75v4.75a.75.75 0 0 1-1.5 0V8.75H2.5a.75.75 0 0 1 0-1.5h4.75V2.5A.75.75 0 0 1 8 1.75",
);

/** Gravity UI `check`: the chosen item of a menu. */
export const CheckIcon = glyph(
  "M13.488 3.43a.75.75 0 0 1 .081 1.058l-6 7a.75.75 0 0 1-1.1.042l-3.5-3.5A.75.75 0 0 1 4.03 6.97l2.928 2.927l5.473-6.385a.75.75 0 0 1 1.057-.081",
);

/** Gravity UI `circle-check-fill`: the review is finished. */
export const CircleCheckFillIcon = glyph(
  "M8 15A7 7 0 1 0 8 1a7 7 0 0 0 0 14m3.1-8.55a.75.75 0 1 0-1.2-.9L7.419 8.858L6.03 7.47a.75.75 0 0 0-1.06 1.06l2 2a.75.75 0 0 0 1.13-.08z",
);

/** Gravity UI `sun`, `moon` and `display`: the light and dark themes, and the system's. */
export const SunIcon = glyph(
  "M8 3a.75.75 0 0 1-.75-.75V.75a.75.75 0 0 1 1.5 0v1.5A.75.75 0 0 1 8 3m0 7.5a2.5 2.5 0 1 0 0-5a2.5 2.5 0 0 0 0 5M8 12a4 4 0 1 0 0-8a4 4 0 0 0 0 8m-.75 3.25a.75.75 0 0 0 1.5 0v-1.5a.75.75 0 0 0-1.5 0zM13 8a.75.75 0 0 1 .75-.75h1.5a.75.75 0 0 1 0 1.5h-1.5A.75.75 0 0 1 13 8M.75 7.25a.75.75 0 0 0 0 1.5h1.5a.75.75 0 0 0 0-1.5zm10.786-2.786a.75.75 0 0 1 0-1.06l1.06-1.06a.75.75 0 0 1 1.06 1.06l-1.06 1.06a.75.75 0 0 1-1.06 0m-9.193 8.132a.75.75 0 0 0 1.06 1.06l1.062-1.06a.75.75 0 0 0-1.061-1.06zm9.193-1.06a.75.75 0 0 1 1.06 0l1.06 1.06a.75.75 0 0 1-1.06 1.06l-1.06-1.06a.75.75 0 0 1 0-1.06M3.404 2.343a.75.75 0 0 0-1.06 1.06l1.06 1.061a.75.75 0 1 0 1.06-1.06z",
);
export const MoonIcon = glyph(
  "M8 13.5a5.5 5.5 0 0 0 2.263-10.514a5.5 5.5 0 0 1-7.278 7.278A5.5 5.5 0 0 0 8 13.5M1.045 8.795a7.001 7.001 0 1 0 7.75-7.75l-.028-.003A7 7 0 0 0 8 1c-.527 0-.59.842-.185 1.18a4 4 0 0 1 .342.322A4 4 0 1 1 2.18 7.814C1.842 7.41 1 7.474 1 8a7 7 0 0 0 .045.794",
);
export const DisplayIcon = glyph(
  "M12 3H4a1.5 1.5 0 0 0-1.5 1.5v4A1.5 1.5 0 0 0 4 10h8a1.5 1.5 0 0 0 1.5-1.5v-4A1.5 1.5 0 0 0 12 3M4 1.5a3 3 0 0 0-3 3v4a3 3 0 0 0 3 3h3.25V13h-2.5a.75.75 0 0 0 0 1.5h6.5a.75.75 0 0 0 0-1.5h-2.5v-1.5H12a3 3 0 0 0 3-3v-4a3 3 0 0 0-3-3z",
);

/** Gravity UI `arrow-left` and `arrow-right`: a link to the previous or next page. */
export const ArrowLeftIcon = glyph(
  "M14.75 8a.75.75 0 0 1-.75.75H3.81l2.72 2.72a.75.75 0 1 1-1.06 1.06l-4-4a.75.75 0 0 1 0-1.06l4-4a.75.75 0 0 1 1.06 1.06L3.81 7.25H14a.75.75 0 0 1 .75.75",
);
export const ArrowRightIcon = glyph(
  "M1.25 8A.75.75 0 0 1 2 7.25h10.19L9.47 4.53a.75.75 0 0 1 1.06-1.06l4 4a.75.75 0 0 1 0 1.06l-4 4a.75.75 0 1 1-1.06-1.06l2.72-2.72H2A.75.75 0 0 1 1.25 8",
);

/** Gravity UI `arrow-up-from-line`, `arrow-down-from-line` and `chevrons-expand-vertical`: more of the file above a hunk, below it, or all of it. */
export const ExpandUpIcon = glyph(
  "M7.47 1.22a.75.75 0 0 1 1.06 0l2.5 2.5a.75.75 0 1 1-1.06 1.06L8.75 3.56v7.69a.75.75 0 0 1-1.5 0V3.56L6.03 4.78a.75.75 0 0 1-1.06-1.06zM1.75 13.5a.75.75 0 0 0 0 1.5h12.5a.75.75 0 0 0 0-1.5z",
);
export const ExpandDownIcon = glyph(
  "M8.53 14.78a.75.75 0 0 1-1.06 0l-2.5-2.5a.75.75 0 1 1 1.06-1.06l1.22 1.22V4.75a.75.75 0 0 1 1.5 0v7.69l1.22-1.22a.75.75 0 1 1 1.06 1.06zM14.25 2.5a.75.75 0 0 0 0-1.5H1.75a.75.75 0 0 0 0 1.5z",
);
export const ExpandAllIcon = glyph(
  "M3.58 4.109a.75.75 0 0 0 1.061 1.06L8 1.811l3.354 3.353a.75.75 0 0 0 1.06-1.06L8.53.22a.75.75 0 0 0-1.06 0zm8.84 7.782a.75.75 0 1 0-1.061-1.06l-3.36 3.358l-3.353-3.353a.75.75 0 1 0-1.06 1.06L7.47 15.78a.75.75 0 0 0 1.06 0z",
);

/** Gravity UI `layout-side-content-left`: a panel with its sidebar, for hiding and showing the file tree. */
export const SidebarIcon = () => (
  <Icon>
    <path
      fill-rule="evenodd"
      clip-rule="evenodd"
      d="M6 3.5h6A1.5 1.5 0 0 1 13.5 5v6a1.5 1.5 0 0 1-1.5 1.5H6zm-1.5 0H4A1.5 1.5 0 0 0 2.5 5v6A1.5 1.5 0 0 0 4 12.5h.5zM1 5a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3z"
    />
  </Icon>
);

const CHEVRON_DOWN =
  "M2.97 5.47a.75.75 0 0 1 1.06 0L8 9.44l3.97-3.97a.75.75 0 1 1 1.06 1.06l-4.5 4.5a.75.75 0 0 1-1.06 0l-4.5-4.5a.75.75 0 0 1 0-1.06";

/** Gravity UI `chevron-down`. */
export const ChevronDownIcon = (props?: { class?: string }) => (
  <Icon class={props?.class}>
    <path fill-rule="evenodd" clip-rule="evenodd" d={CHEVRON_DOWN} />
  </Icon>
);

/** Gravity UI `chevron-down`, turned to point right (Gravity's `chevron-right`). */
export const ChevronRightIcon = (props?: { class?: string }) => (
  <Icon class={props?.class}>
    <path fill-rule="evenodd" clip-rule="evenodd" d={CHEVRON_DOWN} transform="rotate(-90 8 8)" />
  </Icon>
);

const ARROW_UP =
  "M8 14.75a.75.75 0 0 1-.75-.75V3.81L4.53 6.53a.75.75 0 0 1-1.06-1.06l4-4a.75.75 0 0 1 1.06 0l4 4a.75.75 0 0 1-1.06 1.06L8.75 3.81V14a.75.75 0 0 1-.75.75";

/** Gravity UI `arrow-up`. */
export const ArrowUpIcon = () => (
  <Icon>
    <path fill-rule="evenodd" clip-rule="evenodd" d={ARROW_UP} />
  </Icon>
);

/** Gravity UI `arrow-up`, turned over. */
export const ArrowDownIcon = () => (
  <Icon>
    <path fill-rule="evenodd" clip-rule="evenodd" d={ARROW_UP} transform="rotate(180 8 8)" />
  </Icon>
);

// Drawn for mex on the same 16px grid as the Gravity UI icons above.

/** Who wrote a thread's first message (ThreadAvatar): the reviewer. */
export const PersonIcon = glyph(
  "M8 7.5a3 3 0 1 0 0-6a3 3 0 0 0 0 6M2.5 13.25C2.5 10.9 5 9 8 9s5.5 1.9 5.5 4.25c0 .69-.56 1.25-1.25 1.25h-8.5c-.69 0-1.25-.56-1.25-1.25",
);

/** Who wrote a thread's first message (ThreadAvatar): the agent. */
export const SparkleIcon = glyph("M8 1c.4 4.2 2.8 6.6 7 7c-4.2.4-6.6 2.8-7 7c-.4-4.2-2.8-6.6-7-7c4.2-.4 6.6-2.8 7-7");

/** Hides or shows every comment thread of the Code page. */
export const CommentsIcon = glyph(
  "M3.5 2A2.5 2.5 0 0 0 1 4.5v5A2.5 2.5 0 0 0 3.5 12H4v1.75a.75.75 0 0 0 1.2.6L8.5 12h4A2.5 2.5 0 0 0 15 9.5v-5A2.5 2.5 0 0 0 12.5 2zm0 1.5h9a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H8.25a.75.75 0 0 0-.45.15L5.5 12.25v-1a.75.75 0 0 0-.75-.75H3.5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1",
);
