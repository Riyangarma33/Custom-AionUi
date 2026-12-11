/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import mermaid from 'mermaid';
import SyntaxHighlighter from 'react-syntax-highlighter';
import { vs, vs2015 } from 'react-syntax-highlighter/dist/esm/styles/hljs';

import { copyText } from '@/renderer/utils/ui/clipboard';
import { useLayoutContext } from '@/renderer/hooks/context/LayoutContext';
import { Message } from '@arco-design/web-react';
import { Copy, PreviewOpen, Refresh, ZoomIn, ZoomOut } from '@icon-park/react';
import { usePreviewContext } from '@/renderer/pages/conversation/Preview';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import DiagramZoomOverlay from './DiagramZoomOverlay';
import MarkdownIconButton from './MarkdownIconButton';
import { preserveMermaidLabelWrapping, withResponsiveSvg } from './markdownUtils';

type MermaidBlockProps = {
  code: string;
  style?: React.CSSProperties;
  showOpenInPanelButton?: boolean;
  // Enable drag-to-pan + zoom buttons over the rendered diagram. Chat messages and
  // the preview panel opt in via CodeBlock; other callers keep diagrams static by
  // default. Wheel is left to the page so scrolling a long document past a diagram
  // never zooms it (matches the prior Streamdown behaviour the preview shipped with).
  enablePanZoom?: boolean;
};

const MIN_MERMAID_SCALE = 0.25;
const MAX_MERMAID_SCALE = 4;
const MERMAID_ZOOM_STEP = 0.25;
// Pointer movement below this threshold counts as a click (opens the zoom
// overlay) instead of a pan, when drag-to-pan is enabled.
const PAN_CLICK_THRESHOLD = 4;

// initialize() mutates Mermaid's singleton. Keep initialization and the complete
// async render together, including when differently sized diagrams mount at once.
let renderQueue: Promise<unknown> = Promise.resolve();
const renderMermaid = (id: string, source: string, theme: 'light' | 'dark', fontSize: string, fontFamily: string) => {
  const pending = renderQueue.then(async () => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: theme === 'dark' ? 'dark' : 'default',
      fontFamily,
      themeVariables: { fontSize, fontFamily },
      // HTML labels may inherit <pre> whitespace or application/user CSS in the
      // preview and body-mounted zoom portal. Mermaid measures wrapped labels;
      // preserving only font metrics still lets nowrap clip the final SVG.
      // themeCSS participates in measurement AND is embedded in exported SVGs.
      themeCSS: `
        foreignObject > div {
          white-space: break-spaces !important;
          overflow-wrap: anywhere !important;
          word-break: normal !important;
          font-size: ${fontSize} !important;
          font-family: ${fontFamily} !important;
          line-height: 1.5 !important;
        }
        foreignObject > div :is(span, p) {
          white-space: inherit !important;
          overflow-wrap: inherit !important;
          word-break: inherit !important;
          font-size: inherit !important;
          font-family: inherit !important;
          line-height: inherit !important;
          margin: 0 !important;
        }
      `,
      flowchart: { padding: 20, nodeSpacing: 50, rankSpacing: 50 },
    });
    return mermaid.render(id, source);
  });
  // A malformed diagram must not poison later renders.
  // `void` annotation: the awaited value is irrelevant here, and leaving it
  // unannotated infers `any` from mermaid's own render typings (TS7011).
  renderQueue = pending.catch((): void => undefined);
  return pending;
};

function MermaidBlock({ code, style, showOpenInPanelButton = true, enablePanZoom = false }: MermaidBlockProps) {
  const { t } = useTranslation();
  const { openPreview } = usePreviewContext();
  const layout = useLayoutContext();
  const [mobileViewport, setMobileViewport] = useState(
    () => window.matchMedia?.('(max-width: 767px)').matches ?? false
  );
  const isMobile = layout?.isMobile ?? mobileViewport;
  const fontSize = isMobile ? '14px' : '16px';
  // Resolve a real family, not "inherit": measurement happens under document.body,
  // while display may live in a ShadowRoot, a monospace <pre>, or a zoom portal.
  const fontFamily = getComputedStyle(document.body).fontFamily || 'sans-serif';
  useEffect(() => {
    const query = window.matchMedia?.('(max-width: 767px)');
    if (!query) return;
    const update = () => setMobileViewport(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const blockIdRef = useRef(`mermaid-${Math.random().toString(36).slice(2, 10)}`);
  const preferredViewModeRef = useRef<'preview' | 'source' | null>(null);
  const [svg, setSvg] = useState<string | null>(null);
  const [isRendering, setIsRendering] = useState(false);
  const [viewMode, setViewMode] = useState<'preview' | 'source'>('source');
  const [debouncedCode, setDebouncedCode] = useState(code);
  const [currentTheme, setCurrentTheme] = useState<'light' | 'dark'>(() => {
    return (document.documentElement.getAttribute('data-theme') as 'light' | 'dark') || 'light';
  });

  // Pan/zoom transform for the rendered diagram (only used when enablePanZoom).
  const [transform, setTransform] = useState({ scale: 1, x: 0, y: 0 });
  const [isZoomOpen, setIsZoomOpen] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  // A fresh diagram always starts at 1:1 with the overlay closed, so a re-render never
  // leaves the user staring at an off-screen, zoomed-in fragment of the previous
  // diagram. The reset must be batched with the diagram itself instead of running from
  // a `[svg]` effect: React flushes pending passive effects at the start of its next
  // synchronous work loop, so an interaction landing between the render commit and that
  // flush is queued *before* the reset and gets discarded (a swallowed first zoom
  // click while the diagram appears).
  const applyDiagram = React.useCallback((nextSvg: string | null) => {
    setSvg(nextSvg);
    setTransform({ scale: 1, x: 0, y: 0 });
    setIsZoomOpen(false);
  }, []);

  const zoomBy = (delta: number) =>
    setTransform((prev) => ({
      ...prev,
      scale: Math.min(MAX_MERMAID_SCALE, Math.max(MIN_MERMAID_SCALE, Math.round((prev.scale + delta) * 100) / 100)),
    }));
  const resetTransform = () => setTransform({ scale: 1, x: 0, y: 0 });

  const handlePanPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: transform.x,
      originY: transform.y,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsPanning(true);
  };

  const handlePanPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    // Stay in "click" territory until the pointer travels past the threshold so
    // a plain click opens the zoom overlay instead of nudging the diagram.
    if (
      !drag.moved &&
      Math.abs(event.clientX - drag.startX) + Math.abs(event.clientY - drag.startY) < PAN_CLICK_THRESHOLD
    ) {
      return;
    }
    drag.moved = true;
    setTransform((prev) => ({
      ...prev,
      x: drag.originX + (event.clientX - drag.startX),
      y: drag.originY + (event.clientY - drag.startY),
    }));
  };

  const endPan = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const isClick = !drag.moved && event.type === 'pointerup';
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setIsPanning(false);
    if (isClick) setIsZoomOpen(true);
  };

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedCode(code), 300);
    return () => clearTimeout(timer);
  }, [code]);

  useEffect(() => {
    const updateTheme = () => {
      const theme = (document.documentElement.getAttribute('data-theme') as 'light' | 'dark') || 'light';
      setCurrentTheme(theme);
    };

    const observer = new MutationObserver(updateTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const source = debouncedCode.trim();

    if (!source) {
      applyDiagram(null);
      setIsRendering(false);
      setViewMode('source');
      return () => {
        cancelled = true;
      };
    }

    applyDiagram(null);
    setIsRendering(true);

    const renderDiagram = async () => {
      try {
        // Wait for web fonts before measuring labels. Older browsers may not
        // expose FontFaceSet; awaiting undefined is deliberately harmless.
        await document.fonts?.ready;
        if (cancelled) return;
        const { svg: renderedSvg } = await renderMermaid(
          `${blockIdRef.current}-${Date.now()}`,
          source,
          currentTheme,
          fontSize,
          fontFamily
        );

        if (!cancelled) {
          applyDiagram(withResponsiveSvg(preserveMermaidLabelWrapping(renderedSvg)));
          setIsRendering(false);
          setViewMode(preferredViewModeRef.current === 'source' ? 'source' : 'preview');
        }
      } catch {
        if (!cancelled) {
          applyDiagram(null);
          setIsRendering(false);
          setViewMode('source');
        }
      }
    };

    void renderDiagram();

    return () => {
      cancelled = true;
    };
  }, [applyDiagram, debouncedCode, currentTheme, fontSize, fontFamily]);

  const codeTheme = currentTheme === 'dark' ? vs2015 : vs;
  const shouldShowLoading = isRendering && preferredViewModeRef.current !== 'source';
  const summary = code
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  const previewTitle =
    summary && summary.length > 0
      ? `${t('preview.mermaidTitle')}: ${summary.slice(0, 48)}${summary.length > 48 ? '...' : ''}`
      : t('preview.mermaidTitle');

  return (
    <div
      className='mermaid-block'
      style={{
        width: '100%',
        minWidth: 0,
        maxWidth: '100%',
        ...style,
        fontFamily,
        fontSize,
        lineHeight: 'normal',
        whiteSpace: 'normal',
        fontWeight: 400,
      }}
    >
      <div
        style={{
          border: '1px solid var(--bg-3)',
          borderRadius: '0.3rem',
          overflow: 'hidden',
          overflowX: 'auto',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '8px',
            backgroundColor: 'var(--bg-2)',
            borderTopLeftRadius: '0.3rem',
            borderTopRightRadius: '0.3rem',
            padding: '6px 10px',
            borderBottom: '1px solid var(--bg-3)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span
              style={{
                textDecoration: 'none',
                color: 'var(--text-secondary)',
                fontSize: '12px',
                lineHeight: '20px',
              }}
            >
              {'<mermaid>'}
            </span>
            {svg && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <div
                  style={{
                    cursor: 'pointer',
                    color: viewMode === 'preview' ? 'var(--text-primary)' : 'var(--text-secondary)',
                    fontSize: '12px',
                    lineHeight: '20px',
                  }}
                  role='button'
                  tabIndex={0}
                  aria-pressed={viewMode === 'preview'}
                  onMouseDown={(event: React.MouseEvent) => {
                    if (event.button === 0) {
                      // preventDefault keeps focus where it was; the keyboard path below
                      // is the equivalent activation for non-pointer users.
                      event.preventDefault();
                      preferredViewModeRef.current = 'preview';
                      setViewMode('preview');
                    }
                  }}
                  onKeyDown={(event: React.KeyboardEvent) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      preferredViewModeRef.current = 'preview';
                      setViewMode('preview');
                    }
                  }}
                >
                  {t('preview.preview')}
                </div>
                <span style={{ color: 'var(--text-secondary)', fontSize: '12px', lineHeight: '20px' }}>/</span>
                <div
                  style={{
                    cursor: 'pointer',
                    color: viewMode === 'source' ? 'var(--text-primary)' : 'var(--text-secondary)',
                    fontSize: '12px',
                    lineHeight: '20px',
                  }}
                  role='button'
                  tabIndex={0}
                  aria-pressed={viewMode === 'source'}
                  onMouseDown={(event: React.MouseEvent) => {
                    if (event.button === 0) {
                      event.preventDefault();
                      preferredViewModeRef.current = 'source';
                      setViewMode('source');
                    }
                  }}
                  onKeyDown={(event: React.KeyboardEvent) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      preferredViewModeRef.current = 'source';
                      setViewMode('source');
                    }
                  }}
                >
                  {t('preview.source')}
                </div>
              </div>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
            {enablePanZoom && svg && viewMode === 'preview' && (
              <>
                <MarkdownIconButton
                  label={t('preview.zoomOut')}
                  testId='mermaid-zoom-out'
                  onClick={() => zoomBy(-MERMAID_ZOOM_STEP)}
                >
                  <ZoomOut aria-hidden='true' theme='outline' size='16' fill='var(--text-secondary)' />
                </MarkdownIconButton>
                <MarkdownIconButton
                  label={t('preview.zoomIn')}
                  testId='mermaid-zoom-in'
                  onClick={() => zoomBy(MERMAID_ZOOM_STEP)}
                >
                  <ZoomIn aria-hidden='true' theme='outline' size='16' fill='var(--text-secondary)' />
                </MarkdownIconButton>
                <MarkdownIconButton label={t('preview.zoomReset')} testId='mermaid-zoom-reset' onClick={resetTransform}>
                  <Refresh aria-hidden='true' theme='outline' size='16' fill='var(--text-secondary)' />
                </MarkdownIconButton>
              </>
            )}
            {showOpenInPanelButton && (
              <MarkdownIconButton
                label={t('preview.openInPanelTooltip')}
                testId='mermaid-open-in-panel'
                onClick={() => {
                  openPreview(`\`\`\`mermaid\n${code}\n\`\`\``, 'markdown', {
                    title: previewTitle,
                    editable: false,
                  });
                }}
              >
                <PreviewOpen aria-hidden='true' theme='outline' size='18' fill='var(--text-secondary)' />
              </MarkdownIconButton>
            )}
            <MarkdownIconButton
              label={t('common.copy')}
              testId='mermaid-copy'
              onClick={() => {
                void copyText(code)
                  .then(() => {
                    Message.success(t('common.copySuccess'));
                  })
                  .catch(() => {
                    Message.error(t('common.copyFailed'));
                  });
              }}
            >
              <Copy aria-hidden='true' theme='outline' size='18' fill='var(--text-secondary)' />
            </MarkdownIconButton>
          </div>
        </div>

        {svg && viewMode === 'preview' ? (
          enablePanZoom ? (
            <div
              data-testid='mermaid-diagram'
              style={{
                backgroundColor: 'var(--bg-1)',
                padding: '12px',
                position: 'relative',
                overflow: 'hidden',
                cursor: isPanning ? 'grabbing' : 'grab',
                touchAction: 'none',
              }}
              onPointerDown={handlePanPointerDown}
              onPointerMove={handlePanPointerMove}
              onPointerUp={endPan}
              onPointerCancel={endPan}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'center',
                  transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
                  transformOrigin: 'center center',
                  transition: isPanning ? 'none' : 'transform 0.1s ease-out',
                }}
                dangerouslySetInnerHTML={{ __html: svg }}
              />
            </div>
          ) : (
            <div
              data-testid='mermaid-diagram'
              // Click-to-open is keyboard-operable too: this container is the only
              // way to reach the zoom overlay when pan/zoom is disabled.
              role='button'
              tabIndex={0}
              aria-label={t('preview.openInPanelTooltip')}
              onKeyDown={(event: React.KeyboardEvent) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  setIsZoomOpen(true);
                }
              }}
              style={{
                backgroundColor: 'var(--bg-1)',
                padding: '12px',
                overflowX: 'auto',
                display: 'flex',
                justifyContent: 'center',
                cursor: 'zoom-in',
              }}
              onClick={() => setIsZoomOpen(true)}
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          )
        ) : shouldShowLoading ? (
          <div
            data-testid='mermaid-loading'
            style={{
              backgroundColor: 'var(--bg-1)',
              padding: '16px 12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              color: 'var(--text-secondary)',
              fontSize: '13px',
              lineHeight: '20px',
            }}
          >
            <div
              aria-hidden='true'
              className='loading'
              style={{
                width: '12px',
                height: '12px',
                borderRadius: '999px',
                border: '2px solid var(--bg-3)',
                borderTopColor: 'var(--text-secondary)',
                flexShrink: 0,
              }}
            />
            <span>{t('preview.loading')}</span>
          </div>
        ) : (
          <SyntaxHighlighter
            children={code}
            language='mermaid'
            style={codeTheme}
            PreTag='div'
            customStyle={{
              margin: 0,
              borderRadius: 0,
              border: 'none',
              background: 'transparent',
              color: 'var(--text-primary)',
              overflowX: 'auto',
              maxWidth: '100%',
            }}
            codeTagProps={{ style: { color: 'var(--text-primary)' } }}
          />
        )}
      </div>
      {isZoomOpen && svg && (
        <DiagramZoomOverlay svg={svg} onClose={() => setIsZoomOpen(false)} ariaLabel={t('preview.mermaidTitle')} />
      )}
    </div>
  );
}

export default React.memo(MermaidBlock);
