/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TConversationRuntimeSummary } from '@/common/config/storage';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resetConversationRuntimeViewStoreForTest,
  turnCompleted,
} from '@/renderer/pages/conversation/runtime/conversationRuntimeViewStore';
import { useConversationRuntimeView } from '@/renderer/pages/conversation/runtime/useConversationRuntimeView';

const mocks = vi.hoisted(() => ({
  getConversation: vi.fn(),
  reconcileGenerating: vi.fn(),
  reconcileWaiting: vi.fn(),
  generating: new Set<string>(),
  completedListener: undefined as undefined | ((event: Record<string, unknown>) => void),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    conversation: {
      turnCompleted: {
        on: (listener: typeof mocks.completedListener) => {
          mocks.completedListener = listener;
          return () => {
            mocks.completedListener = undefined;
          };
        },
      },
      listChanged: { on: () => () => {} },
    },
  },
}));
vi.mock('@/renderer/pages/conversation/utils/conversationCache', () => ({
  getConversationOrNull: mocks.getConversation,
}));
vi.mock('@/renderer/pages/conversation/GroupedHistory/hooks/useConversationListSync', () => ({
  reconcileGeneratingFromRuntime: mocks.reconcileGenerating,
  reconcileWaitingConfirmationFromRuntime: mocks.reconcileWaiting,
}));

const conversationId = 'fast-context-turn';
const runtime = (overrides: Partial<TConversationRuntimeSummary> = {}): TConversationRuntimeSummary => ({
  state: 'idle',
  can_send_message: true,
  has_task: false,
  task_status: 'finished',
  is_processing: false,
  pending_confirmations: 0,
  turn_id: null,
  ...overrides,
});
const starting = (turnId: string) =>
  runtime({
    state: 'starting',
    can_send_message: false,
    has_task: true,
    task_status: 'running',
    is_processing: true,
    turn_id: turnId,
  });

const complete = (turnId: string) => {
  mocks.completedListener?.({ session_id: conversationId, turn_id: turnId, runtime: runtime() });
  // The sidebar's existing terminal-event handler clears generating separately.
  mocks.generating.delete(conversationId);
};

beforeEach(() => {
  resetConversationRuntimeViewStoreForTest();
  vi.clearAllMocks();
  mocks.generating.clear();
  mocks.getConversation.mockResolvedValue(null);
  mocks.reconcileGenerating.mockImplementation((id: string, processing: boolean) => {
    // Match the real reconciliation contract: mark only; never clear on idle.
    if (processing) mocks.generating.add(id);
  });
});
afterEach(cleanup);

describe('runtime sidebar reconciliation', () => {
  it('does not revive the spinner when completion precedes send-response consumption', async () => {
    const { result } = renderHook(() => useConversationRuntimeView(conversationId));
    await act(async () => {});
    act(() => {
      result.current.markSendStarted();
      complete('turn-1');
      result.current.markSendAccepted('turn-1', starting('turn-1'));
    });
    expect(result.current.isProcessing).toBe(false);
    expect(mocks.reconcileGenerating).toHaveBeenLastCalledWith(conversationId, false);
    expect(mocks.generating.has(conversationId)).toBe(false);
  });

  it('does not revive the spinner or confirmations from a late hydration response', async () => {
    let resolveHydration!: (value: { runtime: TConversationRuntimeSummary }) => void;
    mocks.getConversation.mockReturnValue(
      new Promise((resolve) => {
        resolveHydration = resolve;
      })
    );
    const { result } = renderHook(() => useConversationRuntimeView(conversationId));
    act(() => {
      result.current.markSendStarted();
      complete('turn-1');
    });
    await act(async () => {
      resolveHydration({ runtime: { ...starting('turn-1'), pending_confirmations: 1 } });
    });
    expect(result.current.isProcessing).toBe(false);
    expect(mocks.generating.has(conversationId)).toBe(false);
    expect(mocks.reconcileGenerating).toHaveBeenLastCalledWith(conversationId, false);
    expect(mocks.reconcileWaiting).toHaveBeenLastCalledWith(conversationId, 0);
  });

  it('marks a valid new turn after an earlier completion', async () => {
    const { result } = renderHook(() => useConversationRuntimeView(conversationId));
    await act(async () => {});
    act(() => {
      complete('turn-1');
      result.current.markSendStarted();
      result.current.markSendAccepted('turn-2', starting('turn-2'));
    });
    expect(result.current.activeTurnId).toBe('turn-2');
    expect(mocks.generating.has(conversationId)).toBe(true);
  });

  it('marks processing before an ordinary completion and returns to idle afterward', async () => {
    const { result } = renderHook(() => useConversationRuntimeView(conversationId));
    await act(async () => {});
    act(() => {
      result.current.markSendStarted();
      result.current.markSendAccepted('turn-1', starting('turn-1'));
    });
    expect(result.current.isProcessing).toBe(true);
    expect(mocks.generating.has(conversationId)).toBe(true);
    act(() => complete('turn-1'));
    expect(result.current.isProcessing).toBe(false);
    expect(mocks.generating.has(conversationId)).toBe(false);
  });

  it('hydrates a processing turn even if its stream frames were missed', async () => {
    mocks.getConversation.mockResolvedValue({ runtime: starting('turn-2') });
    const { result } = renderHook(() => useConversationRuntimeView(conversationId));
    await act(async () => {});
    expect(result.current.activeTurnId).toBe('turn-2');
    expect(mocks.generating.has(conversationId)).toBe(true);
  });

  it('does not clear a background-stream spinner on an idle hydration summary', async () => {
    mocks.generating.add(conversationId);
    mocks.getConversation.mockResolvedValue({ runtime: runtime() });
    renderHook(() => useConversationRuntimeView(conversationId));
    await act(async () => {});
    expect(mocks.reconcileGenerating).toHaveBeenLastCalledWith(conversationId, false);
    expect(mocks.generating.has(conversationId)).toBe(true);
  });

  it('preserves the newer active turn on a stale response and late completion', async () => {
    const { result } = renderHook(() => useConversationRuntimeView(conversationId));
    await act(async () => {});
    act(() => {
      complete('turn-1');
      result.current.markSendStarted();
      result.current.markSendAccepted('turn-2', starting('turn-2'));
      result.current.markSendAccepted('turn-1', starting('turn-1'));
      turnCompleted(conversationId, 'turn-1', runtime());
    });
    expect(result.current.activeTurnId).toBe('turn-2');
    expect(result.current.isProcessing).toBe(true);
    expect(mocks.generating.has(conversationId)).toBe(true);
  });
});
