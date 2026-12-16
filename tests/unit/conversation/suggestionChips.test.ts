import { describe, expect, it } from 'vitest';
import type { ConversationSuggestion } from '@/common/adapter/ipcBridge';
import { isValidSuggestion, sameSource } from '@/renderer/pages/conversation/components/SuggestionChips/validation';

const base: ConversationSuggestion = {
  conversation_id: 'c',
  epoch: 'process',
  source_message_id: 'm',
  source_revision: 'r',
  generation: 1,
  outcome: 'ready',
  provenance: 'model',
  choices: ['Explain this'],
  eligible: true,
  cache_miss: false,
  refreshing: false,
  retry: false,
};

describe('suggestion transport safety', () => {
  it('accepts multilingual labels and renders hostile-looking labels only as data', () => {
    expect(isValidSuggestion({ ...base, choices: ['界'.repeat(80), '<script>alert(1)</script>'] })).toBe(true);
  });
  it('rejects oversized, blank, duplicate and control-character labels', () => {
    for (const choices of [['界'.repeat(81)], [' '], ['Example', 'example'], ['a\nb'], ['a', 'b', 'c', 'd', 'e']]) {
      expect(isValidSuggestion({ ...base, choices })).toBe(false);
    }
  });
  it('does not conflate empty ready with an explicit none', () => {
    expect(isValidSuggestion({ ...base, choices: [] })).toBe(false);
    expect(isValidSuggestion({ ...base, choices: [], outcome: 'none' })).toBe(true);
  });
});

describe('draft source revalidation', () => {
  it('accepts only the exact eligible source and generation', () => {
    expect(sameSource({ ...base }, base)).toBe(true);
    for (const change of [
      { conversation_id: 'other' },
      { epoch: 'restart' },
      { generation: 2 },
      { source_message_id: 'new' },
      { source_revision: 'changed' },
      { eligible: false },
    ]) {
      expect(sameSource({ ...base, ...change }, base)).toBe(false);
    }
  });
  it('rejects absent source state', () => {
    expect(sameSource(null, base)).toBe(false);
  });
});
