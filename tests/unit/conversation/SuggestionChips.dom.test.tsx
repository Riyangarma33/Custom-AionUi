import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationSuggestion } from '@/common/adapter/ipcBridge';

const mocks = vi.hoisted(() => ({ read: vi.fn(), refresh: vi.fn(), prefill: vi.fn(), runtime: vi.fn() }));
vi.mock('@/common', () => ({
  ipcBridge: {
    conversation: {
      readSuggestions: { invoke: mocks.read },
      refreshSuggestions: { invoke: mocks.refresh },
      suggestionStream: { on: () => () => {} },
      turnCompleted: { on: () => () => {} },
    },
  },
}));
vi.mock('@/renderer/hooks/chat/useSendBoxDraft', () => ({ requestConversationSendBoxPrefill: mocks.prefill }));
vi.mock('@/renderer/pages/conversation/runtime/useConversationRuntimeView', () => ({
  useConversationRuntimeView: mocks.runtime,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
import SuggestionChips from '@/renderer/pages/conversation/components/SuggestionChips';

const value: ConversationSuggestion = {
  conversation_id: 'c',
  epoch: 'e',
  source_message_id: 'm',
  source_revision: 'r',
  generation: 1,
  outcome: 'ready',
  provenance: 'model',
  choices: ['Explain the trade-offs'],
  eligible: true,
  cache_miss: false,
  refreshing: false,
  retry: false,
};
const mount = () =>
  render(
    <>
      <textarea data-testid='sendbox-input' defaultValue='' />
      <SuggestionChips conversation_id='c' />
    </>
  );
beforeEach(() => {
  mocks.runtime.mockReturnValue({ isProcessing: false });
  mocks.read.mockResolvedValue(value);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('suggestion draft interactions', () => {
  it('fills an empty draft only through prefill without refreshing or sending', async () => {
    mount();
    fireEvent.click(await screen.findByText(value.choices[0]));
    await waitFor(() => expect(mocks.prefill).toHaveBeenCalledWith('c', value.choices[0], { mode: 'replace' }));
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('refresh preserves existing chips while loading and replaces them only on success', async () => {
    let resolve: (result: ConversationSuggestion) => void = () => {};
    mocks.refresh.mockReturnValue(
      new Promise<ConversationSuggestion>((done) => {
        resolve = done;
      })
    );
    mount();
    await screen.findByText(value.choices[0]);
    fireEvent.click(screen.getByRole('button', { name: 'conversation.suggestChips.refreshButton' }));
    expect(screen.getByText(value.choices[0])).toBeTruthy();
    resolve({ ...value, generation: 2, choices: ['A contextual alternative'] });
    await screen.findByText('A contextual alternative');
    expect(mocks.prefill).not.toHaveBeenCalled();
  });
  it('a delayed refresh cannot replace the newly selected conversation', async () => {
    let resolve: (result: ConversationSuggestion) => void = () => {};
    mocks.refresh.mockReturnValue(
      new Promise<ConversationSuggestion>((done) => {
        resolve = done;
      })
    );
    const view = mount();
    await screen.findByText(value.choices[0]);
    fireEvent.click(screen.getByRole('button', { name: 'conversation.suggestChips.refreshButton' }));
    mocks.read.mockResolvedValue({
      ...value,
      conversation_id: 'other',
      generation: 5,
      choices: ['Other conversation'],
    });
    view.rerender(
      <>
        <textarea data-testid='sendbox-input' />
        <SuggestionChips conversation_id='other' />
      </>
    );
    await screen.findByText('Other conversation');
    resolve({ ...value, generation: 9, choices: ['Late old response'] });
    await waitFor(() => expect(screen.queryByText('Late old response')).toBeNull());
    expect(screen.getByText('Other conversation')).toBeTruthy();
    expect(mocks.prefill).not.toHaveBeenCalled();
  });
  it('technical refresh failure retains useful chips and never changes the draft', async () => {
    mocks.refresh.mockRejectedValue(new Error('network failure'));
    mount();
    await screen.findByText(value.choices[0]);
    fireEvent.click(screen.getByRole('button', { name: 'conversation.suggestChips.refreshButton' }));
    await screen.findByText('conversation.suggestChips.refreshRetry');
    expect(screen.getByText(value.choices[0])).toBeTruthy();
    expect(mocks.prefill).not.toHaveBeenCalled();
  });
  it('source changes during draft revalidation prevent insertion', async () => {
    mount();
    await screen.findByText(value.choices[0]);
    mocks.read.mockResolvedValue({ ...value, source_revision: 'new-answer', generation: 2 });
    fireEvent.click(screen.getByText(value.choices[0]));
    await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2));
    expect(mocks.prefill).not.toHaveBeenCalled();
  });
  it('append to a nonempty draft uses only the append prefill mode', async () => {
    mount();
    (screen.getByTestId('sendbox-input') as HTMLTextAreaElement).value = 'Keep this';
    fireEvent.click(await screen.findByText(value.choices[0]));
    fireEvent.click(await screen.findByText('conversation.suggestChips.actionAppend'));
    await waitFor(() => expect(mocks.prefill).toHaveBeenCalledWith('c', value.choices[0], { mode: 'append' }));
  });
  it('cancel preserves a nonempty draft', async () => {
    mount();
    const input = screen.getByTestId('sendbox-input') as HTMLTextAreaElement;
    input.value = 'My draft';
    fireEvent.click(await screen.findByText(value.choices[0]));
    fireEvent.click(await screen.findByText('conversation.suggestChips.actionCancel'));
    expect(mocks.prefill).not.toHaveBeenCalled();
    expect(input.value).toBe('My draft');
  });
  it('rejects a chooser action when typing changed the draft', async () => {
    mount();
    const input = screen.getByTestId('sendbox-input') as HTMLTextAreaElement;
    input.value = 'Original';
    fireEvent.click(await screen.findByText(value.choices[0]));
    const replace = await screen.findByText('conversation.suggestChips.actionReplace');
    input.value = 'New typing';
    fireEvent.click(replace);
    expect(mocks.prefill).not.toHaveBeenCalled();
  });
  it('hides all chips for a running turn without reading suggestions', () => {
    mocks.runtime.mockReturnValue({ isProcessing: true });
    mount();
    expect(screen.queryByTestId('suggestion-chips')).toBeNull();
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it.each([false, true])('restores the same answer chips after an informational turn (mobile=%s)', async (isMobile) => {
    const view = render(<SuggestionChips conversation_id='c' isMobile={isMobile} />);
    await screen.findByText(value.choices[0]);
    mocks.runtime.mockReturnValue({ isProcessing: true });
    view.rerender(<SuggestionChips conversation_id='c' isMobile={isMobile} />);
    expect(screen.queryByTestId('suggestion-chips')).toBeNull();
    mocks.runtime.mockReturnValue({ isProcessing: false });
    view.rerender(<SuggestionChips conversation_id='c' isMobile={isMobile} />);
    await screen.findByText(value.choices[0]);
    expect(mocks.read).toHaveBeenCalledTimes(2);
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.prefill).not.toHaveBeenCalled();
  });
  it('automatic generation shows loading without default chips or a second request', async () => {
    mocks.read.mockResolvedValue({
      ...value,
      outcome: 'unsupported',
      provenance: 'fallback',
      choices: [],
      refreshing: true,
    });
    mount();
    await screen.findByText('conversation.suggestChips.refreshing');
    expect(screen.queryByText('conversation.suggestChips.fallback.summarize')).toBeNull();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('reopening an uncached answer does not automatically request generation', async () => {
    mocks.read.mockResolvedValue({
      ...value,
      outcome: 'unsupported',
      provenance: 'fallback',
      choices: [],
      cache_miss: true,
    });
    mount();
    await screen.findByText('conversation.suggestChips.fallback.summarize');
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('wraps desktop choices and keeps their full labels readable', async () => {
    mount();
    await screen.findByText(value.choices[0]);
    expect(screen.getByTestId('suggestion-choices').className).toContain('flex-wrap');
    expect(screen.getByText(value.choices[0]).className).not.toContain('truncate');
  });
  it('stacks full-width mobile choices with comfortable tap targets', async () => {
    render(<SuggestionChips conversation_id='c' isMobile />);
    const choice = await screen.findByRole('button', { name: `conversation.suggestChips.chipAriaLabel` });
    expect(screen.getByTestId('suggestion-choices').className).toContain('flex-col');
    expect(choice.className).toContain('w-full');
    expect(choice.style.minHeight).toBe('44px');
  });
  it('uses a 13px header and an adjacent compact desktop refresh target', async () => {
    mount();
    const refresh = await screen.findByRole('button', { name: 'conversation.suggestChips.refreshButton' });
    expect(screen.getByText('conversation.suggestChips.rowLabel').className).toContain('text-13px');
    expect(screen.getByTestId('suggestion-chips').className).toContain('grid-cols-[auto_1fr]');
    expect(refresh.style.width).toBe('32px');
  });
  it('provides a 44px mobile refresh hit target', async () => {
    render(<SuggestionChips conversation_id='c' isMobile />);
    const refresh = await screen.findByRole('button', { name: 'conversation.suggestChips.refreshButton' });
    expect(refresh.style.width).toBe('44px');
    expect(refresh.style.height).toBe('44px');
  });
  it('explicit none hides the surface rather than forcing fallback', async () => {
    mocks.read.mockResolvedValue({ ...value, outcome: 'none', choices: [] });
    mount();
    await waitFor(() => expect(mocks.read).toHaveBeenCalled());
    expect(screen.queryByTestId('suggestion-chips')).toBeNull();
  });
});
