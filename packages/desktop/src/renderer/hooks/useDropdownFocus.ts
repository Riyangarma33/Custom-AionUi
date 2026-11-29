/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useId, useRef } from 'react';
import type { KeyboardEvent } from 'react';

/** Focus ownership for an Arco Dropdown whose droplist is a Menu (not a wrapper:
 * Dropdown must clone Menu to preserve item-close and submenu behaviour).
 * Arco 2.66.1 handles item Enter, but neither initial focus nor Up/Down traversal.
 */
export function useDropdownFocus(visible: boolean, onVisibleChange: (visible: boolean) => void) {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const popupId = useId();

  useEffect(() => {
    if (!visible) return;
    let frame: number;
    let attempts = 0;
    const focusFirst = () => {
      const popup = popupRef.current;
      // A portal may mount a frame later than its controlled visibility change.
      // Never focus the persisted/transition-hidden copy of a dropdown.
      const first = popup?.querySelector<HTMLElement>(
        '[role="menuitem"]:not([aria-disabled="true"]):not(.arco-dropdown-menu-disabled)'
      );
      if (first && first.getClientRects().length && getComputedStyle(first).visibility !== 'hidden') {
        first.focus();
      } else if (++attempts < 10) {
        frame = requestAnimationFrame(focusFirst);
      }
    };
    frame = requestAnimationFrame(focusFirst);
    return () => cancelAnimationFrame(frame);
  }, [visible]);

  const onPopupKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // React portal events still bubble through the row. In particular, Enter
    // must never toggle the containing folder or activate its conversation.
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'Tab') {
      // Tab dismisses too; preserve the browser's normal next/previous stop.
      if (event.key === 'Escape') event.preventDefault();
      onVisibleChange(false);
      triggerRef.current?.focus({ preventScroll: true });
      return;
    }
    const target = event.target as HTMLElement;
    if (event.key === 'ArrowRight') {
      const header = target.closest<HTMLElement>('[aria-haspopup="true"][aria-controls]');
      const submenuId = header?.getAttribute('aria-controls');
      if (submenuId) {
        // Arco opens on Right in its own target handler, but leaves focus on
        // the header. Follow only the popup owned by this header, not siblings.
        requestAnimationFrame(() => {
          if (!visible || !header?.isConnected || header.getAttribute('aria-expanded') !== 'true') return;
          const first = document
            .getElementById(submenuId)
            ?.querySelector<HTMLElement>(
              '[role="menuitem"]:not(.arco-dropdown-menu-disabled):not([aria-disabled="true"])'
            );
          if (first?.getClientRects().length && getComputedStyle(first).visibility !== 'hidden') first.focus();
        });
      }
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
    const menu = target.closest('[role="menu"]');
    if (!menu) return;
    // Stay in the active submenu; do not flatten sibling portaled menus.
    // Arco's SubMenu header is focusable but has no menuitem role. Include it
    // or arrow traversal would skip the only keyboard move-to-folder entry.
    const itemSelector = '[role="menuitem"], [aria-haspopup="true"][tabindex]';
    const items = Array.from(menu.querySelectorAll<HTMLElement>(itemSelector)).filter(
      (item) =>
        item.closest('[role="menu"]') === menu &&
        item.getClientRects().length > 0 &&
        item.getAttribute('aria-disabled') !== 'true' &&
        !item.classList.contains('arco-dropdown-menu-disabled')
    );
    if (!items.length) return;
    event.preventDefault();
    const index = items.indexOf(target.closest<HTMLElement>(itemSelector)!);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next].focus();
  };

  return { triggerRef, popupRef, popupId, onPopupKeyDown };
}
