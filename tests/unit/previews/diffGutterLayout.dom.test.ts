import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { html } from 'diff2html';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const renderer = resolve(process.cwd(), 'packages/desktop/src/renderer');
const css = postcss.parse(readFileSync(resolve(renderer, 'components/media/Diff2Html.css'), 'utf8'));
const layout = css.nodes.find((node) => node.type === 'rule' && node.selector === '.aion-diff-layout');

function declarations(selector: string) {
  const values: Record<string, string> = {};
  if (layout?.type !== 'rule') throw new Error('Missing shared diff layout');
  layout.walkRules((rule) => {
    if (rule.selectors.includes(`& ${selector}`)) {
      rule.walkDecls((decl) => {
        values[decl.prop] = decl.value;
      });
    }
  });
  return values;
}

// Wide code, unequal replacement lengths, context, and distant hunks exercise
// both gutter templates and the side-by-side empty-row placeholders.
const wide = 'x'.repeat(300);
const diff = [
  'diff --git a/example.ts b/example.ts',
  '--- a/example.ts',
  '+++ b/example.ts',
  '@@ -29,4 +29,5 @@',
  ' context_29',
  `-old_${wide}`,
  `+new_${wide}`,
  '+extra_added',
  ' context_31',
  ' context_32',
  '@@ -100,3 +101,2 @@',
  ' context_100',
  '-deleted_only',
  ' context_102',
  '',
].join('\n');

describe('diff gutter layout regression', () => {
  it.each(['.d2h-code-linenumber', '.d2h-code-side-linenumber'])(
    'keeps %s in normal table flow rather than anchored outside the scroller',
    (selector) => {
      expect(declarations(selector)).toMatchObject({
        position: 'static',
        display: 'table-cell',
        'vertical-align': 'top',
      });
    }
  );

  it.each(['.d2h-code-line', '.d2h-code-side-line'])('does not reserve a second gutter inside %s', (selector) => {
    expect(declarations(selector)).toMatchObject({ display: 'block', width: 'auto', padding: '0 0.5em' });
  });

  it.each(['.d2h-file-diff', '.d2h-file-side-diff'])('gives %s explicit horizontal scroll ownership', (selector) => {
    expect(declarations(selector)).toMatchObject({ 'min-width': '0', 'overflow-x': 'auto', 'overflow-y': 'hidden' });
  });

  it.each(['line-by-line', 'side-by-side'] as const)(
    'pairs gutters and code within each row in %s mode',
    (outputFormat) => {
      const container = document.createElement('div');
      container.innerHTML = html(diff, { outputFormat, drawFileList: false });
      const gutters = [...container.querySelectorAll('.d2h-code-linenumber, .d2h-code-side-linenumber')];
      expect(gutters.length).toBeGreaterThan(10);
      expect(gutters.every((gutter) => gutter.tagName === 'TD' && gutter.nextElementSibling?.tagName === 'TD')).toBe(
        true
      );
      expect(container.textContent).toContain('context_102');
    }
  );

  it('preserves both old and new number columns, including deleted-only rows', () => {
    const container = document.createElement('div');
    container.innerHTML = html(diff, { outputFormat: 'line-by-line', drawFileList: false });
    const deleted = [...container.querySelectorAll('tr')].find((row) => row.textContent?.includes('deleted_only'));
    expect(deleted?.querySelector('.line-num1')?.textContent?.trim()).toBe('101');
    expect(deleted?.querySelector('.line-num2')?.textContent?.trim()).toBe('');
  });

  it.each(['components/media/Diff2Html.tsx', 'pages/conversation/Preview/components/viewers/DiffViewer.tsx'])(
    'applies the shared stylesheet without compensating gutter overrides in %s',
    (file) => {
      const source = readFileSync(resolve(renderer, file), 'utf8');
      expect(source).toContain('aion-diff-layout');
      expect(source).toMatch(/import ['"].*Diff2Html\.css['"]/);
      expect(source).not.toMatch(/line-num1\]:hidden|ps-45px|td:first-child\]:w-40px/);
    }
  );
});
