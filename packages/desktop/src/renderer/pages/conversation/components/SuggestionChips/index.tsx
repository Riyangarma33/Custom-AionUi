import { ipcBridge } from '@/common';
import { BackendHttpError } from '@/common/adapter/httpBridge';
import type { ConversationSuggestion } from '@/common/adapter/ipcBridge';
import { requestConversationSendBoxPrefill } from '@/renderer/hooks/chat/useSendBoxDraft';
import { useConversationRuntimeView } from '@/renderer/pages/conversation/runtime/useConversationRuntimeView';
import { getChatSurfaceWidthClass } from '@/renderer/pages/conversation/utils/chatSurfaceWidth';
import { Button, Dropdown, Menu, Tooltip } from '@arco-design/web-react';
import { Refresh } from '@icon-park/react';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isValidSuggestion, sameSource } from './validation';

/** Plain-flow optional draft recommendations; never sends or executes a choice. */
export default function SuggestionChips({
  conversation_id,
  isMobile = false,
}: {
  conversation_id: string;
  isMobile?: boolean;
}) {
  const { t } = useTranslation();
  const { isProcessing } = useConversationRuntimeView(conversation_id);
  const [value, setValue] = useState<ConversationSuggestion | null>(null);
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(false);
  const [rateLimited, setRateLimited] = useState(false);
  const [chooser, setChooser] = useState<string | null>(null);
  const chooserDraft = useRef<string | undefined>(undefined);
  const viewVersion = useRef(0);
  const previousView = useRef({ conversation_id, isProcessing });
  if (previousView.current.conversation_id !== conversation_id || previousView.current.isProcessing !== isProcessing) {
    viewVersion.current += 1;
    previousView.current = { conversation_id, isProcessing };
  }
  useEffect(
    () => () => {
      viewVersion.current += 1;
    },
    []
  );
  const live = useRef({ conversation_id, isProcessing, value });
  live.current = { conversation_id, isProcessing, value };

  useEffect(() => {
    let alive = true;
    setValue(null);
    setChooser(null);
    setLoading(false);
    setRetry(false);
    setRateLimited(false);
    if (isProcessing) return;
    const read = () => {
      void ipcBridge.conversation.readSuggestions
        .invoke({ conversation_id })
        .then((next) => {
          if (!alive || !isValidSuggestion(next)) return;
          setValue((previous) =>
            previous && previous.epoch === next.epoch && previous.generation > next.generation ? previous : next
          );
        })
        .catch(() => {
          /* Optional surface: composer remains fully usable. */
        });
    };
    read();
    const unsubscribe = ipcBridge.conversation.suggestionStream.on((event) => {
      if (event.conversation_id === conversation_id) read();
    });
    const completed = ipcBridge.conversation.turnCompleted.on((event) => {
      if (event.session_id === conversation_id) read();
    });
    return () => {
      alive = false;
      unsubscribe();
      completed();
    };
  }, [conversation_id, isProcessing]);

  if (isProcessing || !value?.eligible || value.conversation_id !== conversation_id || value.outcome === 'none')
    return null;
  const choices =
    value.outcome === 'ready'
      ? value.choices
      : value.refreshing
        ? []
        : [
            t('conversation.suggestChips.fallback.summarize'),
            t('conversation.suggestChips.fallback.explainSimply'),
            t('conversation.suggestChips.fallback.concreteExample'),
          ];

  const refresh = async () => {
    if (loading || !value.source_message_id || !value.source_revision) return;
    const captured = value;
    const version = viewVersion.current;
    setLoading(true);
    setRetry(false);
    setRateLimited(false);
    try {
      const next = await ipcBridge.conversation.refreshSuggestions.invoke({
        conversation_id,
        epoch: value.epoch,
        source_message_id: value.source_message_id,
        source_revision: value.source_revision,
        generation: value.generation,
      });
      if (
        viewVersion.current === version &&
        live.current.conversation_id === conversation_id &&
        !live.current.isProcessing &&
        isValidSuggestion(next)
      ) {
        setValue((previous) =>
          previous && previous.epoch === next.epoch && previous.generation > next.generation ? previous : next
        );
      }
    } catch (error: unknown) {
      // A timeout/conflict may have advanced the server generation. Reconcile
      // once (read-only), never automatically retry a model request.
      try {
        const authoritative = await ipcBridge.conversation.readSuggestions.invoke({ conversation_id });
        if (viewVersion.current === version && isValidSuggestion(authoritative)) {
          setValue((previous) =>
            previous && previous.epoch === authoritative.epoch && previous.generation > authoritative.generation
              ? previous
              : authoritative
          );
        }
      } catch {
        /* Preserve the existing set when the server is unreachable. */
      }
      if (viewVersion.current === version && error instanceof BackendHttpError && error.status === 429)
        setRateLimited(true);
      if (
        viewVersion.current === version &&
        sameSource(live.current.value, captured) &&
        live.current.conversation_id === conversation_id
      )
        setRetry(true);
    } finally {
      if (viewVersion.current === version && live.current.conversation_id === conversation_id) setLoading(false);
    }
  };

  const input = () => document.querySelector<HTMLTextAreaElement>('[data-testid="sendbox-input"]');
  const insert = async (choice: string, mode: 'append' | 'replace') => {
    const captured = value;
    const version = viewVersion.current;
    const draft = chooser === choice ? chooserDraft.current : input()?.value;
    if (input()?.value !== draft) {
      setChooser(null);
      return;
    }
    setChooser(null);
    try {
      const current = await ipcBridge.conversation.readSuggestions.invoke({ conversation_id });
      if (
        viewVersion.current !== version ||
        !input() ||
        !sameSource(current, captured) ||
        !sameSource(live.current.value, captured) ||
        live.current.conversation_id !== conversation_id ||
        live.current.isProcessing ||
        input()?.value !== draft
      )
        return;
      requestConversationSendBoxPrefill(conversation_id, choice, { mode });
    } catch {
      /* Stale/ineligible source must never overwrite a draft. */
    }
  };

  return (
    <div
      data-testid='suggestion-chips'
      role='group'
      aria-label={t('conversation.suggestChips.rowLabel')}
      className={`${getChatSurfaceWidthClass()} shrink-0 min-w-0 flex items-center gap-6px py-4px`}
    >
      <div className='flex gap-6px min-w-0 overflow-x-auto overscroll-contain flex-1'>
        {choices.map((choice) => (
          <Dropdown
            key={choice}
            trigger='click'
            popupVisible={chooser === choice}
            onVisibleChange={(visible) => {
              if (!visible) setChooser(null);
            }}
            droplist={
              <Menu
                onClickMenuItem={(key) => {
                  if (key === 'cancel') setChooser(null);
                  else void insert(choice, key === 'append' ? 'append' : 'replace');
                }}
              >
                <Menu.Item key='append'>{t('conversation.suggestChips.actionAppend')}</Menu.Item>
                <Menu.Item key='replace'>{t('conversation.suggestChips.actionReplace')}</Menu.Item>
                <Menu.Item key='cancel'>{t('conversation.suggestChips.actionCancel')}</Menu.Item>
              </Menu>
            }
          >
            <Button
              shape='round'
              size={isMobile ? 'default' : 'small'}
              className='shrink-0 max-w-240px'
              style={{ minHeight: isMobile ? 40 : 28 }}
              title={choice}
              aria-label={t('conversation.suggestChips.chipAriaLabel', { text: choice })}
              onClick={() => {
                if (input()?.value) {
                  chooserDraft.current = input()?.value;
                  setChooser(choice);
                } else void insert(choice, 'replace');
              }}
            >
              <span className='block truncate'>{choice}</span>
            </Button>
          </Dropdown>
        ))}
      </div>
      {value.provenance === 'fallback' && (
        <Tooltip content={t('conversation.suggestChips.provenanceFallback')}>
          <span className='text-12px text-t-secondary' aria-label={t('conversation.suggestChips.provenanceFallback')}>
            ⓘ
          </span>
        </Tooltip>
      )}
      <Tooltip
        content={
          rateLimited
            ? t('conversation.suggestChips.refreshRateLimited')
            : retry || value.retry
              ? t('conversation.suggestChips.refreshRetry')
              : t('conversation.suggestChips.refreshButton')
        }
      >
        <Button
          shape='circle'
          size='small'
          loading={loading || value.refreshing}
          disabled={loading || value.refreshing}
          icon={<Refresh size={16} />}
          aria-label={t('conversation.suggestChips.refreshButton')}
          onClick={() => void refresh()}
        />
      </Tooltip>
      <span className='sr-only' role='status'>
        {loading || value.refreshing
          ? t('conversation.suggestChips.refreshing')
          : rateLimited
            ? t('conversation.suggestChips.refreshRateLimited')
            : retry || value.retry
              ? t('conversation.suggestChips.refreshRetry')
              : ''}
      </span>
    </div>
  );
}
