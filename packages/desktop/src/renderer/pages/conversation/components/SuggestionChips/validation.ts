import type { ConversationSuggestion } from '@/common/adapter/ipcBridge';

/** Reject malformed transport data rather than presenting it as an intentional none. */
export function isValidSuggestion(value: ConversationSuggestion): boolean {
  return Boolean(
    value &&
    typeof value.epoch === 'string' &&
    typeof value.conversation_id === 'string' &&
    typeof value.eligible === 'boolean' &&
    typeof value.refreshing === 'boolean' &&
    typeof value.retry === 'boolean' &&
    typeof value.cache_miss === 'boolean' &&
    (!value.eligible || (typeof value.source_message_id === 'string' && typeof value.source_revision === 'string')) &&
    Number.isSafeInteger(value.generation) &&
    value.generation >= 0 &&
    ['ready', 'none', 'failed', 'unsupported'].includes(value.outcome) &&
    ['model', 'fallback'].includes(value.provenance) &&
    Array.isArray(value.choices) &&
    value.choices.length <= 4 &&
    value.choices.every(
      (choice) =>
        typeof choice === 'string' &&
        choice.trim().length > 0 &&
        [...choice].length <= 80 &&
        ![...choice].some((character) => {
          const code = character.codePointAt(0) ?? 0;
          return code < 32 || (code >= 127 && code <= 159);
        })
    ) &&
    new Set(value.choices.map((choice) => choice.trim().toLowerCase())).size === value.choices.length &&
    (value.outcome !== 'ready' || (value.choices.length > 0 && value.provenance === 'model')) &&
    (value.outcome !== 'none' || (value.choices.length === 0 && value.provenance === 'model'))
  );
}

/** A chooser/result may only target the exact source and request the user saw. */
export function sameSource(a: ConversationSuggestion | null, b: ConversationSuggestion): boolean {
  return Boolean(
    a?.eligible &&
    a.conversation_id === b.conversation_id &&
    a.epoch === b.epoch &&
    a.generation === b.generation &&
    a.source_message_id === b.source_message_id &&
    a.source_revision === b.source_revision
  );
}
