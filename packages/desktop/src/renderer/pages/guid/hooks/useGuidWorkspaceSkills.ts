import { ipcBridge } from '@/common';
import { useEffect, useState } from 'react';

export type GuidSkill = { name: string; description: string; isAuto: boolean; source?: string };
const NO_SKILLS: GuidSkill[] = [];

export function useGuidWorkspaceSkills(workspace: string) {
  const [state, setState] = useState(() => ({
    workspace,
    skills: NO_SKILLS,
    selected: [] as string[],
    reviewing: false,
    refreshing: false,
  }));
  // Reset before children (including the send handler) render for another project.
  if (state.workspace !== workspace) {
    setState({ workspace, skills: NO_SKILLS, selected: [], reviewing: false, refreshing: false });
  }
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!workspace) return;
    let active = true;
    void ipcBridge.fs.listAvailableSkills.invoke({ workspace }).then(
      (catalog) => {
        if (!active) return;
        const skills = catalog
          .filter((skill) => skill.source === 'workspace')
          .map(({ name, description }) => ({ name, description, isAuto: false, source: 'workspace' }));
        setState((current) =>
          current.workspace === workspace
            ? {
                ...current,
                skills,
                refreshing: false,
                selected: current.selected.filter((name) => skills.some((skill) => skill.name === name)),
              }
            : current
        );
      },
      () => {
        if (active) {
          setState((current) => (current.workspace === workspace ? { ...current, refreshing: false } : current));
        }
      }
    );
    return () => {
      active = false;
    };
  }, [workspace, revision]);

  const update = (change: (current: typeof state) => typeof state) => {
    setState((current) => (current.workspace === workspace ? change(current) : current));
  };
  return {
    skills: state.workspace === workspace ? state.skills : NO_SKILLS,
    selected: state.workspace === workspace ? state.selected : [],
    reviewing: state.workspace === workspace && state.reviewing,
    refreshing: state.workspace === workspace && state.refreshing,
    review: () => update((current) => ({ ...current, reviewing: true })),
    enableAll: () =>
      update((current) => ({ ...current, reviewing: true, selected: current.skills.map((skill) => skill.name) })),
    turnAllOff: () => update((current) => ({ ...current, selected: [] })),
    toggle: (name: string) =>
      update((current) => ({
        ...current,
        selected: current.selected.includes(name)
          ? current.selected.filter((skill) => skill !== name)
          : [...current.selected, name],
      })),
    refreshForReview: () => {
      update((current) => ({ ...current, reviewing: true, refreshing: true }));
      setRevision((current) => current + 1);
    },
  };
}
