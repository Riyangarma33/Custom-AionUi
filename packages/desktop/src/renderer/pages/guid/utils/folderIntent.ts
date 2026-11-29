import type { ConversationFolder } from '@/common/config/clientSettings';

export type GuidFolderIntent = { workspace: string; group_id: string };

/** Resolve the same live destination for the Guid chip and conversation creation. */
export const resolveGuidFolder = (
  intent: GuidFolderIntent | undefined,
  workspace: string,
  folders: readonly ConversationFolder[] = []
): ConversationFolder | undefined => {
  if (!intent || intent.workspace !== workspace) return undefined;
  return folders.find((folder) => folder.group_id === intent.group_id && folder.workspace === workspace);
};
