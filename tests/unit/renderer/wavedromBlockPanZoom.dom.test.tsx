/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

const renderAnyMock = vi.hoisted(() => vi.fn());
const stringifyMock = vi.hoisted(() => vi.fn());

vi.mock('wavedrom', () => ({
  default: { renderAny: renderAnyMock, onml: { stringify: stringifyMock } },
}));

vi.mock('wavedrom/skins/default.js', () => ({
  default: { default: { name: 'default-skin' } },
}));

vi.mock('wavedrom/skins/dark.js', () => ({
  default: { dark: { name: 'dark-skin' } },
}));

vi.mock('@/renderer/pages/conversation/Preview', () => ({
  usePreviewContext: () => ({ openPreview: vi.fn() }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('react-syntax-highlighter', () => ({
  default: ({ children }: { children?: React.ReactNode }) => <pre data-testid='wavedrom-source'>{children}</pre>,
}));
vi.mock('react-syntax-highlighter/dist/esm/styles/hljs', () => ({ vs: {}, vs2015: {} }));

vi.mock('@arco-design/web-react', () => ({
  Message: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/renderer/utils/ui/clipboard', () => ({
  copyText: vi.fn().mockResolvedValue(undefined),
}));

// icon-park icons render as clickable spans that forward data-testid/title/onClick.
// Extra props are spread through, matching the real @icon-park/react behaviour the
// a11y assertions rely on.
const makeIcon = vi.hoisted(() => (name: string) => (props: Record<string, unknown>) => (
  <span data-icon={name} {...props} />
));

vi.mock('@icon-park/react', () => ({
  Copy: makeIcon('copy'),
  PreviewOpen: makeIcon('preview-open'),
  ZoomIn: makeIcon('zoom-in'),
  ZoomOut: makeIcon('zoom-out'),
  Refresh: makeIcon('refresh'),
  Close: makeIcon('close'),
}));

import WavedromBlock from '@/renderer/components/Markdown/WavedromBlock';

// jsdom lacks the pointer capture API used by the drag handlers.
beforeAll(() => {
  Object.defineProperty(Element.prototype, 'setPointerCapture', {
    value: vi.fn(),
    configurable: true,
    writable: true,
  });
  Object.defineProperty(Element.prototype, 'hasPointerCapture', {
    value: vi.fn(() => false),
    configurable: true,
    writable: true,
  });
  Object.defineProperty(Element.prototype, 'releasePointerCapture', {
    value: vi.fn(),
    configurable: true,
    writable: true,
  });
});

const VALID_WAVEJSON = JSON.stringify({
  signal: [
    { name: 'clk', wave: 'p......' },
    { name: 'Data', wave: 'x345x.', data: ['a', 'b', 'c', 'd'] },
  ],
});

describe('WavedromBlock pan/zoom', () => {
  beforeEach(() => {
    renderAnyMock.mockReset().mockReturnValue(['svg', {}, '']);
    stringifyMock.mockReset().mockReturnValue('<svg viewBox="0 0 100 50" width="100"></svg>');
    document.documentElement.setAttribute('data-theme', 'light');
  });

  it('renders a static diagram without zoom controls by default', () => {
    render(<WavedromBlock code={VALID_WAVEJSON} />);
    const diagram = screen.getByTestId('wavedrom-diagram');
    // Default path scrolls natively and exposes no zoom controls.
    expect(diagram.style.overflowX).toBe('auto');
    expect(screen.queryByTestId('wavedrom-zoom-in')).toBeNull();
    expect(screen.queryByTestId('wavedrom-zoom-reset')).toBeNull();
  });

  it('shows zoom controls and applies/resets scale when enablePanZoom is set', () => {
    render(<WavedromBlock code={VALID_WAVEJSON} enablePanZoom />);
    const diagram = screen.getByTestId('wavedrom-diagram');
    // Pan viewport clips (hidden overflow) instead of native scroll.
    expect(diagram.style.overflow).toBe('hidden');

    const inner = diagram.firstElementChild as HTMLElement;
    expect(inner.style.transform).toContain('scale(1)');

    fireEvent.click(screen.getByTestId('wavedrom-zoom-in'));
    expect(inner.style.transform).toContain('scale(1.25)');

    fireEvent.click(screen.getByTestId('wavedrom-zoom-out'));
    expect(inner.style.transform).toContain('scale(1)');

    fireEvent.click(screen.getByTestId('wavedrom-zoom-in'));
    fireEvent.click(screen.getByTestId('wavedrom-zoom-reset'));
    expect(inner.style.transform).toContain('translate(0px, 0px) scale(1)');
  });

  it('opens the zoom overlay when the static diagram is clicked', () => {
    render(<WavedromBlock code={VALID_WAVEJSON} />);
    const diagram = screen.getByTestId('wavedrom-diagram');
    fireEvent.click(diagram);
    expect(screen.getByTestId('diagram-zoom-overlay')).toBeInTheDocument();
  });

  it('opens the zoom overlay on click without panning when drag-to-pan is enabled', () => {
    render(<WavedromBlock code={VALID_WAVEJSON} enablePanZoom />);
    const diagram = screen.getByTestId('wavedrom-diagram');

    fireEvent.pointerDown(diagram, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(diagram, { pointerId: 1, clientX: 12, clientY: 11 });
    fireEvent.pointerUp(diagram, { pointerId: 1 });

    const inner = diagram.firstElementChild as HTMLElement;
    expect(inner.style.transform).toContain('translate(0px, 0px) scale(1)');
    expect(screen.getByTestId('diagram-zoom-overlay')).toBeInTheDocument();
  });

  it('pans instead of opening the overlay when the pointer drags past the threshold', () => {
    render(<WavedromBlock code={VALID_WAVEJSON} enablePanZoom />);
    const diagram = screen.getByTestId('wavedrom-diagram');

    fireEvent.pointerDown(diagram, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(diagram, { pointerId: 1, clientX: 60, clientY: 40 });
    fireEvent.pointerUp(diagram, { pointerId: 1 });

    const inner = diagram.firstElementChild as HTMLElement;
    expect(inner.style.transform).toContain('translate(50px, 30px)');
    expect(screen.queryByTestId('diagram-zoom-overlay')).toBeNull();
  });

  // Phase 3.14 companion a11y fix (same defect class as the Mermaid block).
  it('exposes the zoom controls as named buttons and keeps the test ids stable', () => {
    render(<WavedromBlock code={VALID_WAVEJSON} enablePanZoom />);

    const zoomIn = screen.getByRole('button', { name: 'preview.zoomIn' });
    expect(zoomIn).toBe(screen.getByTestId('wavedrom-zoom-in'));
    expect(zoomIn.tagName).toBe('BUTTON');
    expect(screen.getByTestId('wavedrom-zoom-out').tagName).toBe('BUTTON');
    expect(screen.getByTestId('wavedrom-zoom-reset').tagName).toBe('BUTTON');
    expect(screen.getByTestId('wavedrom-copy').querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it('activates zoom and reset from the keyboard', async () => {
    const user = userEvent.setup();
    render(<WavedromBlock code={VALID_WAVEJSON} enablePanZoom />);
    const inner = (screen.getByTestId('wavedrom-diagram') as HTMLElement).firstElementChild as HTMLElement;

    const zoomIn = screen.getByTestId('wavedrom-zoom-in');
    zoomIn.focus();
    await user.keyboard('{Enter}');
    expect(inner.style.transform).toContain('scale(1.25)');

    const reset = screen.getByTestId('wavedrom-zoom-reset');
    reset.focus();
    await user.keyboard('{Enter}');
    expect(inner.style.transform).toContain('translate(0px, 0px) scale(1)');
  });

  it('opens the static diagram overlay from the keyboard', async () => {
    const user = userEvent.setup();
    render(<WavedromBlock code={VALID_WAVEJSON} />);
    const diagram = screen.getByTestId('wavedrom-diagram');

    expect(diagram.getAttribute('role')).toBe('button');
    expect(diagram.getAttribute('tabindex')).toBe('0');
    diagram.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('diagram-zoom-overlay')).toBeInTheDocument();
  });

  it('closes the zoom overlay via its close button', () => {
    render(<WavedromBlock code={VALID_WAVEJSON} />);
    fireEvent.click(screen.getByTestId('wavedrom-diagram'));
    expect(screen.getByTestId('diagram-zoom-overlay')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('diagram-overlay-close'));
    expect(screen.queryByTestId('diagram-zoom-overlay')).toBeNull();
  });
});
