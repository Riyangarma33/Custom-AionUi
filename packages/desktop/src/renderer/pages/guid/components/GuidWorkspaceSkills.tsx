import { Button, Checkbox } from '@arco-design/web-react';
import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { useGuidWorkspaceSkills } from '../hooks/useGuidWorkspaceSkills';

export default function GuidWorkspaceSkills({
  state,
  disabled,
}: {
  state: ReturnType<typeof useGuidWorkspaceSkills>;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const { skills, selected, reviewing } = state;
  if (skills.length === 0) return null;

  return (
    <section aria-labelledby={titleId} className='mb-12px p-8px rounded-8px border border-[var(--bg-3)] text-13px'>
      <div id={titleId} className='font-medium text-t-primary' aria-live='polite'>
        {reviewing
          ? t('guid.workspaceSkills.enabledCount', { enabled: selected.length, total: skills.length })
          : t('guid.workspaceSkills.foundCount', { total: skills.length })}
      </div>
      <p className='my-4px text-t-secondary'>
        {reviewing ? t('guid.workspaceSkills.checkedHint') : t('guid.workspaceSkills.offHint')}
      </p>
      {reviewing && (
        <div className='flex flex-col gap-4px max-h-140px overflow-y-auto my-6px'>
          {skills.map((skill) => (
            <div key={skill.name} className='flex flex-wrap items-center gap-6px'>
              <Checkbox
                checked={selected.includes(skill.name)}
                disabled={disabled}
                onChange={() => state.toggle(skill.name)}
              >
                <span title={skill.description} className='break-all text-t-primary'>
                  {skill.name}
                </span>
              </Checkbox>
              <span className='rounded px-4px text-11px bg-[var(--color-primary-light-1)] text-primary-6'>
                {t('conversation.bindings.workspaceTag')}
              </span>
            </div>
          ))}
        </div>
      )}
      <div className='flex flex-wrap gap-8px'>
        {selected.length < skills.length && (
          <Button size='small' disabled={disabled} onClick={state.enableAll}>
            {t('guid.workspaceSkills.enableAll')}
          </Button>
        )}
        {!reviewing && (
          <Button size='small' disabled={disabled} onClick={state.review}>
            {t('guid.workspaceSkills.review')}
          </Button>
        )}
        {reviewing && (
          <Button size='small' disabled={disabled || selected.length === 0} onClick={state.turnAllOff}>
            {t('guid.workspaceSkills.turnAllOff')}
          </Button>
        )}
      </div>
    </section>
  );
}
