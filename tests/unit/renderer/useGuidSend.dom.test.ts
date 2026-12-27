/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, renderHook } from '@testing-library/react';
import { Message } from '@arco-design/web-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IMcpServer } from '@/common/config/storage';
import { BackendHttpError } from '@/common/adapter/httpBridge';
import { emitter } from '@/renderer/utils/emitter';
import { useGuidSend, type GuidSendDeps } from '@/renderer/pages/guid/hooks/useGuidSend';

const createConversationInvokeMock = vi.fn();
const swrMutateMock = vi.fn();

vi.mock('@/common', () => ({
  ipcBridge: {
    conversation: {
      create: {
        invoke: (...args: unknown[]) => createConversationInvokeMock(...args),
      },
    },
  },
}));

vi.mock('@/renderer/utils/emitter', () => ({
  emitter: {
    emit: vi.fn(),
  },
}));

vi.mock('swr', () => ({
  mutate: (...args: unknown[]) => swrMutateMock(...args),
}));

vi.mock('@/renderer/utils/workspace/workspaceHistory', () => ({
  updateWorkspaceTime: vi.fn(),
}));

vi.mock('@arco-design/web-react', () => ({
  Message: {
    warning: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const createDeps = (): GuidSendDeps => ({
  input: 'hello',
  setInput: vi.fn(),
  files: [],
  setFiles: vi.fn(),
  dir: '',
  folders: [
    { group_id: 'folder-1', workspace: '/folder-workspace', name: 'Test Folder', parent_id: null, order_key: 0 },
  ],
  setDir: vi.fn(),
  setLoading: vi.fn(),
  loading: false,
  selectedAssistantId: 'assistant-1',
  selectedAssistantBackend: 'claude',
  selectedMode: 'bypassPermissions',
  selectedAcpModel: 'claude-opus',
  current_model: undefined,
  guidDisabledBuiltinSkills: undefined,
  guidEnabledSkills: undefined,
  assistantDefaultSkillIds: undefined,
  assistantDefaultDisabledBuiltinSkillIds: undefined,
  availableMcpServers: [{ id: 'mcp-user', name: 'User MCP', enabled: true, builtin: false } as IMcpServer],
  selectedMcpServerIds: ['mcp-user'],
  assistantDefaultMcpIds: undefined,
  isGoogleAuth: false,
  setMentionOpen: vi.fn(),
  setMentionQuery: vi.fn(),
  setMentionSelectorOpen: vi.fn(),
  setMentionActiveIndex: vi.fn(),
  navigate: vi.fn(() => Promise.resolve()) as never,
  t: vi.fn((key: string, options?: { defaultValue?: string }) => options?.defaultValue || key) as never,
  localeKey: 'zh-CN',
});

describe('useGuidSend', () => {
  beforeEach(() => {
    vi.mocked(emitter.emit).mockClear();
    vi.mocked(Message.success).mockClear();
    createConversationInvokeMock.mockReset();
    createConversationInvokeMock.mockResolvedValue({ id: 'conv-1' });
    swrMutateMock.mockReset();
    swrMutateMock.mockResolvedValue(undefined);
  });

  it('rejects an obsolete navigation handler without creating or clearing the draft', async () => {
    const deps = createDeps();
    let current = true;
    deps.isNavigationCurrent = () => current;
    const { result } = renderHook(() => useGuidSend(deps));
    // Browser history advances after render but before the next page commits.
    current = false;
    await act(async () => {
      result.current.sendMessageHandler();
      await result.current.handleSend();
    });
    expect(createConversationInvokeMock).not.toHaveBeenCalled();
    expect(deps.setLoading).not.toHaveBeenCalled();
    expect(deps.setInput).not.toHaveBeenCalled();
    expect(deps.setDir).not.toHaveBeenCalled();
    current = true;
    await act(async () => {
      await result.current.handleSend();
    });
    expect(createConversationInvokeMock).toHaveBeenCalledTimes(1);
  });

  it('preserves the draft and asks for review when the checked catalog is stale', async () => {
    const deps = createDeps();
    deps.dir = '/project';
    deps.selectedWorkspaceSkillNames = ['removed'];
    deps.onWorkspaceSkillsChanged = vi.fn();
    createConversationInvokeMock.mockRejectedValueOnce(
      new BackendHttpError({
        method: 'POST',
        path: '/api/conversations',
        status: 409,
        body: { code: 'WORKSPACE_SKILL_SELECTION_STALE', error: 'Review the workspace skills' },
      })
    );
    const { result } = renderHook(() => useGuidSend(deps));
    await act(async () => result.current.sendMessageHandler());
    expect(deps.onWorkspaceSkillsChanged).toHaveBeenCalledOnce();
    expect(Message.warning).toHaveBeenCalledWith('guid.workspaceSkills.selectionStale');
    expect(deps.setInput).not.toHaveBeenCalled();
    expect(deps.setDir).not.toHaveBeenCalled();
    expect(deps.navigate).not.toHaveBeenCalled();
  });

  describe.each(['aionrs', 'claude'])('workspace skill payload (%s)', (backend) => {
    it.each([
      ['/project', ['project-skill'], ['project-skill']],
      ['/project', [], undefined],
      ['', ['project-skill'], undefined],
    ] as const)('sends only checked names for %j with %j', async (dir, checked, expected) => {
      const deps = createDeps();
      deps.dir = dir;
      deps.selectedAssistantBackend = backend;
      deps.current_model = { use_model: 'test' } as never;
      deps.selectedWorkspaceSkillNames = checked;
      deps.guidEnabledSkills = ['assistant-skill'];
      deps.guidDisabledBuiltinSkills = ['builtin-skill'];
      const { result } = renderHook(() => useGuidSend(deps));
      await act(async () => result.current.handleSend());
      const payload = createConversationInvokeMock.mock.calls[0][0];
      expect(payload.extra.selected_workspace_skill_names).toEqual(expected);
      expect(payload.assistant.conversation_overrides).toMatchObject({
        skill_ids: ['assistant-skill'],
        disabled_builtin_skill_ids: ['builtin-skill'],
      });
    });
  });

  describe.each(['aionrs', 'claude'])('folder creation (%s)', (backend) => {
    it.each([
      ['/folder-workspace', true],
      ['', false], // Detach before first send.
      ['/different-workspace', false],
    ] as const)('guards membership for resolved workspace %s', async (dir, belongs) => {
      const deps = createDeps();
      deps.selectedAssistantBackend = backend;
      deps.selectedAssistantId = `bare:${backend}`;
      deps.current_model = { provider_id: 'openai', model: 'test', use_model: 'test' } as never;
      deps.folderIntent = { workspace: '/folder-workspace', group_id: 'folder-1' };
      deps.dir = '/folder-workspace';
      const { result, rerender } = renderHook(() => useGuidSend(deps));
      deps.dir = dir;
      rerender();
      await act(async () => {
        await result.current.handleSend();
      });
      const payload = createConversationInvokeMock.mock.calls[0][0];
      expect(payload.extra.workspace).toBe(dir);
      if (belongs) {
        expect(deps.t).toHaveBeenCalledWith('conversation.history.createdInFolder', { name: 'Test Folder' });
        expect(Message.success).toHaveBeenCalledWith('conversation.history.createdInFolder');
        expect(payload.extra.group_id).toBe('folder-1');
        expect(emitter.emit).toHaveBeenCalledWith('conversation.folder.reveal', {
          groupId: 'folder-1',
          workspace: '/folder-workspace',
        });
      } else {
        expect(Message.success).not.toHaveBeenCalled();
        expect(payload.extra).not.toHaveProperty('group_id');
        expect(emitter.emit).not.toHaveBeenCalledWith('conversation.folder.reveal', expect.anything());
      }
    });
  });

  describe.each(['aionrs', 'claude'])('folder confirmation (%s)', (backend) => {
    it.each(['', 'hello'])('confirms a filed create with input %j', async (input) => {
      const deps = createDeps();
      deps.current_model = { use_model: 'test' } as never;
      Object.assign(deps, {
        input,
        dir: '/folder-workspace',
        selectedAssistantBackend: backend,
        folderIntent: { workspace: '/folder-workspace', group_id: 'folder-1' },
      });
      const { result } = renderHook(() => useGuidSend(deps));
      await act(async () => {
        await result.current.handleSend();
      });
      expect(Message.success).toHaveBeenCalledTimes(1);
      expect(deps.t).toHaveBeenCalledWith('conversation.history.createdInFolder', { name: 'Test Folder' });
    });

    it.each(['deleted', 'foreign', 'no-intent', 'failure', 'missing-id'])('does not confirm %s', async (scenario) => {
      const deps = createDeps();
      deps.current_model = { use_model: 'test' } as never;
      Object.assign(deps, {
        dir: '/folder-workspace',
        selectedAssistantBackend: backend,
        folderIntent: { workspace: '/folder-workspace', group_id: 'folder-1' },
      });
      if (scenario === 'deleted') deps.folders = [];
      if (scenario === 'foreign') deps.folders = deps.folders?.map((folder) => ({ ...folder, workspace: '/foreign' }));
      if (scenario === 'no-intent') deps.folderIntent = undefined;
      if (scenario === 'failure') createConversationInvokeMock.mockRejectedValueOnce(new Error('create failed'));
      if (scenario === 'missing-id') createConversationInvokeMock.mockResolvedValueOnce({});
      const { result } = renderHook(() => useGuidSend(deps));
      await act(async () => {
        if (scenario === 'failure') await expect(result.current.handleSend()).rejects.toThrow('create failed');
        else await result.current.handleSend();
      });
      expect(Message.success).not.toHaveBeenCalled();
      if (['deleted', 'foreign', 'no-intent'].includes(scenario)) {
        expect(createConversationInvokeMock.mock.calls[0][0].extra).not.toHaveProperty('group_id');
      }
    });
  });

  it('passes selected mode into assistant conversation overrides when creating a preset ACP conversation', async () => {
    const deps = createDeps();
    (deps as any).selectedThoughtLevelValue = 'high';

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    expect(createConversationInvokeMock).toHaveBeenCalledTimes(1);
    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.type).toBeUndefined();
    expect('model' in payload).toBe(false);
    expect(payload.assistant?.conversation_overrides?.permission).toBe('bypassPermissions');
    expect(payload.assistant?.conversation_overrides?.model).toBe('claude-opus');
    expect(payload.assistant?.conversation_overrides?.thought_level).toBe('high');
    expect(payload.extra.backend).toBeUndefined();
    expect(payload.extra.agent_name).toBeUndefined();
    expect(payload.extra.agent_id).toBeUndefined();
    expect(payload.extra.custom_agent_id).toBeUndefined();
    expect(payload.extra.preset_rules).toBeUndefined();
    expect(payload.extra.preset_context).toBeUndefined();
    expect(payload.extra.session_mode).toBeUndefined();
    expect(payload.extra.current_model_id).toBeUndefined();
    expect(payload.extra.preset_assistant_id).toBeUndefined();
    expect(swrMutateMock).toHaveBeenCalledWith('guid.assistant.detail.assistant-1.zh-CN');
    expect(swrMutateMock).toHaveBeenCalledWith('assistants.list');
  });

  it('falls back to assistant default skill and MCP ids for preset conversations before local Guid overrides exist', async () => {
    const deps = createDeps();
    deps.guidEnabledSkills = undefined;
    deps.guidDisabledBuiltinSkills = undefined;
    deps.assistantDefaultSkillIds = ['assistant-skill'];
    deps.assistantDefaultDisabledBuiltinSkillIds = ['builtin-skill'];
    deps.selectedMcpServerIds = undefined;
    deps.assistantDefaultMcpIds = ['mcp-user'];

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.assistant?.conversation_overrides?.skill_ids).toEqual(['assistant-skill']);
    expect(payload.assistant?.conversation_overrides?.disabled_builtin_skill_ids).toEqual(['builtin-skill']);
    expect(payload.assistant?.conversation_overrides?.mcp_ids).toEqual(['mcp-user']);
    expect(payload.extra.selected_mcp_server_ids).toEqual(['mcp-user']);
  });

  it('preserves builtin MCP ids in assistant overrides while only sending user MCP ids to runtime selection', async () => {
    const deps = createDeps();
    deps.availableMcpServers = [
      { id: 'mcp-user', name: 'User MCP', enabled: true, builtin: false } as IMcpServer,
      { id: 'builtin-mcp', name: 'Builtin MCP', enabled: true, builtin: true } as IMcpServer,
    ];
    deps.selectedMcpServerIds = ['mcp-user', 'builtin-mcp'];

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.assistant?.conversation_overrides?.mcp_ids).toEqual(['mcp-user', 'builtin-mcp']);
    expect(payload.extra.selected_mcp_server_ids).toEqual(['mcp-user']);
    expect(payload.extra.selected_session_mcp_servers).toEqual([expect.objectContaining({ id: 'builtin-mcp' })]);
  });

  it('does not write legacy preset_assistant_id for preset assistant sends', async () => {
    const deps = createDeps();

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.assistant?.id).toBe('assistant-1');
    expect(payload.extra.preset_assistant_id).toBeUndefined();
  });

  it('forwards local skill overrides through assistant conversation overrides for ACP assistants', async () => {
    const deps = createDeps();
    deps.guidEnabledSkills = ['pdf-reader'];
    deps.guidDisabledBuiltinSkills = ['todo-tracker'];

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.assistant?.id).toBe('assistant-1');
    expect(payload.assistant?.conversation_overrides?.skill_ids).toEqual(['pdf-reader']);
    expect(payload.assistant?.conversation_overrides?.disabled_builtin_skill_ids).toEqual(['todo-tracker']);
  });

  it('forwards local skill overrides for generated Aion CLI assistants through assistant conversation overrides', async () => {
    const deps = createDeps();
    deps.selectedAssistantId = 'bare:aionrs';
    deps.selectedAssistantBackend = 'aionrs';
    deps.current_model = { provider_id: 'openai', model: 'gemini-2.5-pro', use_model: 'gemini-2.5-pro' } as never;
    deps.guidEnabledSkills = ['pdf-reader'];
    deps.guidDisabledBuiltinSkills = ['todo-tracker'];

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.type).toBeUndefined();
    expect(payload.model).toBe(deps.current_model);
    expect(payload.assistant?.id).toBe('bare:aionrs');
    expect(payload.assistant?.conversation_overrides?.skill_ids).toEqual(['pdf-reader']);
    expect(payload.assistant?.conversation_overrides?.disabled_builtin_skill_ids).toEqual(['todo-tracker']);
    expect(payload.extra.session_mode).toBeUndefined();
  });

  it('does not write legacy preset_assistant_id for generated Aion CLI assistant conversations', async () => {
    const deps = createDeps();
    deps.selectedAssistantId = 'bare:aionrs';
    deps.selectedAssistantBackend = 'aionrs';
    deps.current_model = { provider_id: 'openai', model: 'gemini-2.5-pro', use_model: 'gemini-2.5-pro' } as never;

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.assistant?.id).toBe('bare:aionrs');
    expect(payload.extra.preset_assistant_id).toBeUndefined();
  });

  it('does not write legacy preset_assistant_id for generated ACP assistant conversations', async () => {
    const deps = createDeps();
    deps.selectedAssistantId = 'bare:claude';
    deps.selectedAssistantBackend = 'claude';
    deps.current_model = { provider_id: 'anthropic', model: 'claude-sonnet', use_model: 'claude-sonnet' } as never;

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.assistant?.id).toBe('bare:claude');
    expect(payload.type).toBeUndefined();
    expect('model' in payload).toBe(false);
    expect(payload.extra.preset_assistant_id).toBeUndefined();
    expect(payload.extra.backend).toBeUndefined();
  });

  it('does not hand a CLI agent the aionrs provider model on its first turn', async () => {
    // Reproduces the first-use failure: before the agent's catalog has been
    // probed there is no ACP model to offer, and the provider selection used to
    // fill the gap. A brand new Antigravity conversation therefore started on
    // `gemini-3.1-pro-preview` — a model agy has never heard of — and the turn
    // died with USER_LLM_PROVIDER_MODEL_NOT_FOUND. Once the catalog landed the
    // earlier option won again, which is why it only ever showed up on a fresh
    // machine.
    const deps = createDeps();
    deps.selectedAssistantBackend = 'antigravity';
    deps.selectedAcpModel = null;
    deps.current_model = { id: 'p1', name: 'Gemini', use_model: 'gemini-3.1-pro-preview' } as never;

    const { result } = renderHook(() => useGuidSend(deps));
    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    // No model at all: the agent then starts on its own default, which is what
    // "the user has not picked one" actually means.
    expect(payload.assistant.conversation_overrides.model).toBeUndefined();
  });

  it('still gives aionrs its provider model', async () => {
    // The fallback exists for aionrs, whose model IS the provider selection.
    const deps = createDeps();
    deps.selectedAssistantBackend = 'aionrs';
    deps.selectedAcpModel = null;
    deps.current_model = { id: 'p1', name: 'Gemini', use_model: 'gemini-3.1-pro-preview' } as never;

    const { result } = renderHook(() => useGuidSend(deps));
    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.assistant.conversation_overrides.model).toBe('gemini-3.1-pro-preview');
  });

  it('sends no model override for a CLI agent when the user has not picked one', async () => {
    // The agent's own catalog is NOT a stand-in for the user's intent. It used to be
    // substituted here, so an unpicked conversation inherited whatever the agent's LAST
    // session had written back — for claude usually its `default` row, which pins the
    // account default and overrides the user's own ANTHROPIC_MODEL. Omitting the override
    // is what lets the agent resolve the model from the user's config, exactly as its CLI
    // does; the aionrs provider model stays gated to aionrs.
    const deps = createDeps();
    deps.selectedAssistantBackend = 'antigravity';
    deps.selectedAcpModel = null;
    deps.current_model = { id: 'p1', name: 'Gemini', use_model: 'gemini-3.1-pro-preview' } as never;

    const { result } = renderHook(() => useGuidSend(deps));
    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.assistant.conversation_overrides.model).toBeUndefined();
  });

  it('sends the model the user actually picked for a CLI agent', async () => {
    const deps = createDeps();
    deps.selectedAssistantBackend = 'claude';
    deps.selectedAcpModel = 'default';
    deps.current_model = { id: 'p1', name: 'Gemini', use_model: 'gemini-3.1-pro-preview' } as never;

    const { result } = renderHook(() => useGuidSend(deps));
    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    // `default` is a real row of claude's catalog, not a synonym for "unpicked": it must
    // travel so the agent runs the account default the row advertises.
    expect(payload.assistant.conversation_overrides.model).toBe('default');
  });

  it('does not create a conversation without assistant identity', async () => {
    const deps = createDeps();
    deps.selectedAssistantId = null;
    deps.selectedAssistantBackend = 'claude';

    const { result } = renderHook(() => useGuidSend(deps));

    expect(result.current.isButtonDisabled).toBe(true);

    await act(async () => {
      await result.current.handleSend();
    });

    expect(createConversationInvokeMock).not.toHaveBeenCalled();
  });

  it('allows an empty-input start: creates the conversation but stashes no initial ACP message', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const deps = createDeps();
    deps.input = '   '; // whitespace only counts as empty

    const { result } = renderHook(() => useGuidSend(deps));

    // Empty input is no longer gated once an assistant is selected.
    expect(result.current.isButtonDisabled).toBe(false);

    await act(async () => {
      await result.current.handleSend();
    });

    expect(createConversationInvokeMock).toHaveBeenCalledTimes(1);
    expect(deps.navigate).toHaveBeenCalledWith('/conversation/conv-1');
    // No initial message is queued, so the window opens idle on the empty state.
    expect(setItemSpy).not.toHaveBeenCalledWith('acp_initial_message_conv-1', expect.anything());
    setItemSpy.mockRestore();
  });

  it('allows an empty-input start for aionrs without stashing an initial message', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const deps = createDeps();
    deps.input = '';
    deps.selectedAssistantBackend = 'aionrs';
    deps.current_model = { provider_id: 'openai', model: 'gemini-2.5-pro', use_model: 'gemini-2.5-pro' } as never;

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    expect(createConversationInvokeMock).toHaveBeenCalledTimes(1);
    expect(deps.navigate).toHaveBeenCalledWith('/conversation/conv-1');
    expect(setItemSpy).not.toHaveBeenCalledWith('aionrs_initial_message_conv-1', expect.anything());
    setItemSpy.mockRestore();
  });
});
