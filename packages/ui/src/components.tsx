/**
 * The small set of primitives the app composes from. They carry the theme and
 * nothing else: no state, no data fetching. A `Disclosure` is open or closed as
 * the person left it until its `open` prop changes; React never reads it back.
 */

import type { ReactNode } from "react";

export function Panel({
  title,
  subtitle,
  children,
  testId,
  attributes,
}: {
  title?: string;
  subtitle?: string;
  children: ReactNode;
  testId?: string;
  /** Extra `data-` attributes on the panel itself. */
  attributes?: Record<`data-${string}`, string>;
}) {
  return (
    <section className="spdex-panel" data-testid={testId} {...attributes}>
      {title ? <h2 className="spdex-panel__title">{title}</h2> : null}
      {subtitle ? <p className="spdex-panel__subtitle">{subtitle}</p> : null}
      {children}
    </section>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="spdex-field">
      <span className="spdex-field__label">{label}</span>
      {children}
      {hint ? <span className="spdex-field__hint">{hint}</span> : null}
    </label>
  );
}

/**
 * A label and its value on one line. `label` takes a node rather than a
 * string so a glossary `Term` can sit in it; `testId` goes on the value.
 */
export function Row({ label, value, testId }: { label: ReactNode; value: ReactNode; testId?: string }) {
  return (
    <div className="spdex-row">
      <span className="spdex-row__label">{label}</span>
      <span className="spdex-row__value" data-testid={testId}>
        {value}
      </span>
    </div>
  );
}

export type BannerTone = "ok" | "warn" | "danger";

/**
 * A titled notice.
 *
 * A danger banner is an `alert`, so a screen reader interrupts to announce it.
 * That is right for what the app puts in one: a Guard refusal, an error, an
 * account that forwards what it receives. The quieter tones stay `status`,
 * which waits its turn. Nothing but the role differs between tones here.
 */
export function Banner({
  tone,
  title,
  children,
  testId,
  onClose,
}: {
  tone: BannerTone;
  /** Usually a string; a node when the title carries a `Term` or a tag. */
  title: ReactNode;
  children?: ReactNode;
  testId?: string;
  /** Puts an × at the end of the title. */
  onClose?: () => void;
}) {
  return (
    <div
      className={`spdex-banner spdex-banner--${tone}`}
      data-testid={testId}
      role={tone === "danger" ? "alert" : "status"}
    >
      <div className="spdex-banner__title">
        {onClose === undefined ? (
          title
        ) : (
          <>
            <span>{title}</span>
            <button type="button" className="spdex-banner__close" aria-label="Close" data-testid={testId === undefined ? undefined : `${testId}-dismiss`} onClick={onClose}>
              ×
            </button>
          </>
        )}
      </div>
      {children ? <div>{children}</div> : null}
    </div>
  );
}

export function Toggle<T extends string>({
  options,
  value,
  onChange,
  testId,
  labelledBy,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  testId?: string;
  /**
   * The id of the visible label that names the choice ("View"). The buttons
   * then form a group with that name, so a screen reader hears "View,
   * Simple, pressed" rather than two unnamed pressed buttons.
   */
  labelledBy?: string;
}) {
  return (
    <div
      className="spdex-toggle"
      data-testid={testId}
      role={labelledBy === undefined ? undefined : "group"}
      aria-labelledby={labelledBy}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="spdex-toggle__option"
          aria-pressed={option.value === value}
          data-testid={`${testId ?? "toggle"}-${option.value}`}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Button({
  children,
  onClick,
  disabled,
  variant = "solid",
  testId,
  type = "button",
  label,
  expanded,
  ariaDisabled,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: "solid" | "ghost";
  testId?: string;
  type?: "button" | "submit";
  /**
   * The name assistive technology reads, where the visible words are the same
   * on several buttons ("Add back to my plans" on each of three vault cards)
   * and only this says which one it is.
   */
  label?: string;
  /** For a button that opens a question under it: whether that is open now. */
  expanded?: boolean;
  /**
   * Unavailable for now but still focusable: `aria-disabled` rather than
   * `disabled`, so a keyboard user who pressed it keeps their place while it
   * is busy (a native disabled button drops focus to the page). A click does
   * nothing while it is set.
   */
  ariaDisabled?: boolean;
}) {
  return (
    <button
      type={type}
      className={variant === "ghost" ? "spdex-button spdex-button--ghost" : "spdex-button"}
      onClick={ariaDisabled ? undefined : onClick}
      disabled={disabled}
      data-testid={testId}
      aria-label={label}
      aria-expanded={expanded}
      aria-disabled={ariaDisabled ? true : undefined}
    >
      {children}
    </button>
  );
}

/**
 * A section that can be folded away: a styled `<details>` and `<summary>`.
 *
 * Native rather than scripted, so it opens from the keyboard and announces
 * whether it is expanded with no code here, and in Chromium find-in-page opens
 * a closed one to show a match.
 *
 * `open` is applied when it *changes*, and the browser owns the state in
 * between: React writes the attribute only when the prop differs from the last
 * render, so it leaves a user's own click alone. That is exactly "open by
 * default in expert mode, but let me close it": pass `open={mode === "expert"}`.
 * A caller that needs to know the state (to remember it, say) passes
 * `onToggle`, which reports every change: the user's, and the prop's own, since
 * the browser fires `toggle` for both.
 *
 * Content inside a closed `<details>` is in the DOM but not rendered, so a test
 * that expects it to be visible has to open the disclosure first. The summary
 * gets `${testId}-summary` for that.
 *
 * `group` makes siblings of a kind an exclusive accordion: disclosures that
 * share it open one at a time. It is the browser's own `<details name>`, so it
 * needs no script, and a browser without it lets several open, which is
 * harmless. Opening one closes the other in the same group, and the browser
 * fires `toggle` on both.
 */
export function Disclosure({
  summary,
  children,
  open,
  onToggle,
  testId,
  group,
}: {
  summary: ReactNode;
  children: ReactNode;
  open?: boolean;
  onToggle?: (open: boolean) => void;
  testId?: string;
  group?: string;
}) {
  return (
    <details
      className="spdex-disclosure"
      open={open}
      name={group}
      data-testid={testId}
      onToggle={onToggle ? (event) => onToggle(event.currentTarget.open) : undefined}
    >
      <summary
        className="spdex-disclosure__summary"
        data-testid={testId === undefined ? undefined : `${testId}-summary`}
      >
        {summary}
      </summary>
      <div className="spdex-disclosure__body">{children}</div>
    </details>
  );
}

// Escape only reaches a focused term, so leaving it is what ends the dismissal:
// Tab back to the word and its meaning shows again.
/**
 * How far along something is: a bar with a hazard-stripe fill, and the count
 * beside it.
 *
 * `value: null` means the count is not known, and the bar says "unknown". An
 * empty bar would claim "none yet", which is a different statement and possibly
 * a false one. The bar's width is clamped to the track; the text is not, so a
 * count that somehow ran past `max` shows as exactly that rather than as a
 * reassuring full bar.
 *
 * The `progressbar` role is on the track and the visible count is hidden from
 * assistive technology, because `aria-valuetext` already says the same thing
 * ("3 of 10" where the screen shows "3 / 10").
 */
export function Progress({
  value,
  max,
  label,
  valueText,
  testId,
}: {
  value: number | null;
  max: number;
  label: string;
  valueText?: string;
  testId?: string;
}) {
  const known = value !== null && Number.isFinite(value) && Number.isFinite(max) && max > 0;
  const clamped = known ? Math.min(Math.max(value, 0), max) : 0;
  // Compact on screen, words for a screen reader, which would say "slash".
  const shown = valueText ?? (known ? `${value} / ${max}` : "unknown");
  const spoken = valueText ?? (known ? `${value} of ${max}` : "unknown");
  return (
    <div className="spdex-progress" data-testid={testId}>
      <div
        className={`spdex-progress__track${known ? "" : " spdex-progress__track--unknown"}`}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={Number.isFinite(max) && max > 0 ? max : undefined}
        aria-valuenow={known ? clamped : undefined}
        aria-valuetext={spoken}
      >
        {known && clamped > 0 ? (
          <div className="spdex-progress__fill" style={{ width: `${(clamped / max) * 100}%` }} />
        ) : null}
      </div>
      <span className="spdex-progress__value" aria-hidden="true">
        {shown}
      </span>
    </div>
  );
}

/**
 * `action` is the person's move in a normal flow — fund a new plan, confirm a
 * buy that is due — and `attention` is something wrong. Kept apart so the
 * alarm colour means a fault, not "your turn".
 */
export type PillStatus = "running" | "paused" | "done" | "action" | "attention";

const PILL_LABELS: Record<PillStatus, string> = {
  running: "Running",
  paused: "Paused",
  done: "Done",
  action: "Your turn",
  attention: "Needs attention",
};

/**
 * A status in one word, on a fill that matches it.
 *
 * Colour is never the only signal: every pill carries its word and a marker
 * shape of its own (stripes, bars, a solid square, a play arrow, a diamond),
 * so the five read apart in greyscale too. `data-status` gives tests a hook that does not
 * depend on the wording, which is uppercased by CSS and may change.
 */
export function Pill({ status, children, testId }: { status: PillStatus; children?: ReactNode; testId?: string }) {
  return (
    <span className={`spdex-pill spdex-pill--${status}`} data-status={status} data-testid={testId}>
      {children ?? PILL_LABELS[status]}
    </span>
  );
}

/**
 * One figure, big, with a small label above it.
 *
 * A `null` or `undefined` value renders the word "unknown" rather than a zero
 * or a dash, because that is what the app knows. As with `Row`, `testId` goes
 * on the value, so a test reads the figure without the label. Several stats
 * side by side go in a `<div className="spdex-statgrid">`.
 */
export function Stat({
  label,
  value,
  hint,
  testId,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  testId?: string;
}) {
  const unknown = value === null || value === undefined;
  return (
    <div className="spdex-stat">
      <span className="spdex-stat__label">{label}</span>
      <span className={`spdex-stat__value${unknown ? " spdex-stat__value--unknown" : ""}`} data-testid={testId}>
        {unknown ? "unknown" : value}
      </span>
      {hint ? <span className="spdex-stat__hint">{hint}</span> : null}
    </div>
  );
}

// ─── Tiles ─────────────────────────────────────────────────────────────────
