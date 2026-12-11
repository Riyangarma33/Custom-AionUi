/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';

type MarkdownIconButtonProps = {
  /** Screen-reader + tooltip label. Icon-only controls must never rely on the glyph alone. */
  label: string;
  onClick: () => void;
  /** Kept identical to the pre-existing value so automation hooks and tests do not move. */
  testId?: string;
  disabled?: boolean;
  /** Layout tweaks merged over the reset style (e.g. a different flex basis). */
  style?: React.CSSProperties;
  className?: string;
  children: React.ReactNode;
};

/**
 * Neutralises the browser's button chrome so wrapping an icon does not change a
 * single pixel: the icon used to be the whole hit target, and it still is.
 */
const resetStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 0,
  margin: 0,
  border: 'none',
  background: 'transparent',
  color: 'inherit',
  font: 'inherit',
  lineHeight: 0,
  flexShrink: 0,
  cursor: 'pointer',
};

const disabledStyle: React.CSSProperties = {
  cursor: 'not-allowed',
  opacity: 0.45,
};

/**
 * Accessible wrapper for the icon-only controls in the Markdown blocks
 * (Mermaid/Wavedrom zoom + open-in-preview, code copy/expand).
 *
 * These were bare icon-park `<svg>` elements carrying only `onClick`,
 * `cursor: pointer` and a `data-testid` — unreachable by keyboard, invisible to
 * assistive tech, and invisible to semantic DOM indexers too. A real
 * `<button type="button">` fixes the user-facing defect (focus, Enter/Space,
 * accessible name) rather than merely making tooling smarter about it.
 *
 * `aria-hidden` on the child keeps the icon itself out of the accessibility
 * tree so the button exposes exactly one name.
 */
const MarkdownIconButton = React.forwardRef<HTMLButtonElement, MarkdownIconButtonProps>(function MarkdownIconButton(
  { label, onClick, testId, disabled, style, className, children },
  ref
) {
  return (
    <button
      ref={ref}
      type='button'
      // `title` preserves the hover tooltip these controls already had.
      title={label}
      aria-label={label}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      data-testid={testId}
      className={className}
      style={{ ...resetStyle, ...(disabled ? disabledStyle : null), ...style }}
      onClick={onClick}
    >
      {children}
    </button>
  );
});

export default MarkdownIconButton;
