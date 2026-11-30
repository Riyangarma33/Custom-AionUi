import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import GuidWorkspaceFootnote from '@/renderer/pages/guid/components/GuidWorkspaceFootnote';
import { resolveGuidFolder } from '@/renderer/pages/guid/utils/folderIntent';
import type { ConversationFolder } from '@/common/config/clientSettings';

vi.mock('@/common', () => ({ ipcBridge: {} }));
vi.mock('@/renderer/components/workspace', () => ({ getRecentWorkspaces: () => [], addRecentWorkspace: vi.fn() }));
vi.mock('@/renderer/components/base', () => ({ AionInlineSearchInput: () => null }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { name: string }) => (options ? `Destination folder: ${options.name}` : key),
  }),
}));

const intent = { workspace: '/project', group_id: 'folder-1' };
const folders: ConversationFolder[] = [{ ...intent, name: 'Test Folder', parent_id: null, order_key: 0 }];
const Destination = ({
  dir,
  catalog = folders,
  withIntent = true,
}: {
  dir: string;
  catalog?: ConversationFolder[];
  withIntent?: boolean;
}) =>
  React.createElement(GuidWorkspaceFootnote, {
    workspaceDir: dir,
    destinationFolderName: resolveGuidFolder(withIntent ? intent : undefined, dir, catalog)?.name,
    onSelectWorkspace: vi.fn(),
    onClearWorkspace: vi.fn(),
  });

afterEach(cleanup);

describe('Guid folder destination', () => {
  it('uses a theme-inheriting open-folder icon and a decorative hierarchy separator', () => {
    const { container } = render(React.createElement(Destination, { dir: '/project' }));
    expect(screen.getByRole('note').querySelector('.i-icon-folder-open [stroke="currentColor"]')).not.toBeNull();
    expect(container.querySelector('.i-icon-right')?.parentElement?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('note').querySelector('button, [tabindex]')).toBeNull();
  });

  it.each(['', '/other'])('removes the chip immediately on workspace change to %j', (dir) => {
    const { rerender } = render(React.createElement(Destination, { dir: '/project' }));
    expect(screen.getByRole('note').textContent).toBe('Test Folder');
    expect(screen.getByRole('note').hasAttribute('tabindex')).toBe(false);
    rerender(React.createElement(Destination, { dir }));
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('does not infer intent from a project or plain Guid entry', () => {
    const { rerender } = render(React.createElement(Destination, { dir: '/project', withIntent: false }));
    expect(screen.queryByRole('note')).toBeNull();
    rerender(React.createElement(Destination, { dir: '', withIntent: false }));
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('updates renamed folders and removes deleted folders live', () => {
    const { rerender } = render(React.createElement(Destination, { dir: '/project' }));
    const name = 'Very long folder name '.repeat(10);
    rerender(React.createElement(Destination, { dir: '/project', catalog: [{ ...folders[0], name }] }));
    expect(screen.getByRole('note').getAttribute('aria-label')).toBe(`Destination folder: ${name}`);
    rerender(React.createElement(Destination, { dir: '/project', catalog: [] }));
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('rejects a foreign-workspace catalog entry even when the id matches', () => {
    render(React.createElement(Destination, { dir: '/project', catalog: [{ ...folders[0], workspace: '/foreign' }] }));
    expect(screen.queryByRole('note')).toBeNull();
  });
});
