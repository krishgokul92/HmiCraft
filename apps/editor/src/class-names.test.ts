/**
 * Every class name in the editor's components has a rule in some stylesheet. A missing rule is
 * invisible to the other tests, but the user sees it: the value menu, the grid's track list and
 * the shadow fields once shipped as bare browser defaults.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = dirname(fileURLToPath(import.meta.url));

/** Names that only mark an element, for a test, a query or a reader of the page: no rule needed. */
const MARKERS = new Set([
  'bloom-rows',
  'budget',
  'clips',
  'csv-bind',
  'diff-text',
  'font-fallback',
  'grid-overlay',
  'kind-image',
  'kind-literal',
  'layer-choice',
  'materials',
  'menu',
  'override-value',
  'paint-dialog',
  'part-reset',
  'parts',
  'path-anchors',
  'path-draft',
  'problem-group',
  'rotate',
  'rule',
  'ruler',
  'selected-part',
  'selection-boxes',
  'settings-control',
  'settings-label',
  'sm-data-name',
  'stack-overlay',
  'tl-node-label',
  'tl-scale',
  'tl-summary',
  'tree-section',
  'unknown',
  'viewport-section',
  'vk-preset',
]);

function filesWith(ending: RegExp): string[] {
  return readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((f) => ending.test(f))
    .map((f) => join(SRC, f));
}

/** The class names that some rule of a stylesheet mentions. */
function ruledClasses(): Set<string> {
  const css = filesWith(/\.css$/)
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  return new Set([...css.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map((m) => m[1]!));
}

/** Calls `add` with each whole class name that an expression can give. */
function eachClass(node: ts.Node, add: (name: string) => void): void {
  const words = (text: string) => {
    for (const w of text.split(/\s+/)) if (/^[A-Za-z_][\w-]*$/.test(w)) add(w);
  };
  if (ts.isStringLiteralLike(node)) {
    words(node.text);
  } else if (ts.isTemplateExpression(node)) {
    // A word that touches ${…} is put together at run time: it is not a name yet.
    const parts = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)];
    parts.forEach((part, i) => {
      let text = part;
      if (i > 0) text = text.replace(/^\S+/, '');
      if (i < parts.length - 1) text = text.replace(/\S+$/, '');
      words(text);
    });
    for (const s of node.templateSpans) eachClass(s.expression, add);
  } else if (ts.isConditionalExpression(node)) {
    eachClass(node.whenTrue, add);
    eachClass(node.whenFalse, add);
  } else if (ts.isBinaryExpression(node)) {
    // `a + b`, `a ?? b` and `a || b` give both; the left side of `a && b` is only a question.
    const { PlusToken, QuestionQuestionToken, BarBarToken, AmpersandAmpersandToken } =
      ts.SyntaxKind;
    const kind = node.operatorToken.kind;
    const both = [PlusToken, QuestionQuestionToken, BarBarToken] as ts.SyntaxKind[];
    if (both.includes(kind)) eachClass(node.left, add);
    if (both.includes(kind) || kind === AmpersandAmpersandToken) eachClass(node.right, add);
  } else if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) {
    eachClass(node.expression, add);
  } else if (ts.isArrayLiteralExpression(node)) {
    for (const e of node.elements) eachClass(e, add);
  } else if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ['join', 'filter'].includes(node.expression.name.text)
  ) {
    eachClass(node.expression.expression, add);
  }
}

/** The class names of the components, each with the places that use it. */
function usedClasses(): Map<string, string[]> {
  const used = new Map<string, string[]>();
  for (const file of filesWith(/(?<!\.test)\.tsx$/)) {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const visit = (node: ts.Node) => {
      if (ts.isJsxAttribute(node) && node.name.getText() === 'className' && node.initializer) {
        const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        const value = ts.isJsxExpression(node.initializer)
          ? node.initializer.expression
          : node.initializer;
        if (value)
          eachClass(value, (name) => {
            const places = used.get(name) ?? [];
            places.push(`${relative(SRC, file).replaceAll('\\', '/')}:${line}`);
            used.set(name, places);
          });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return used;
}

describe('class names', () => {
  const ruled = ruledClasses();
  const used = usedClasses();

  it('each has a rule in a stylesheet', () => {
    expect(used.size).toBeGreaterThan(500);
    const bare = [...used]
      .filter(([name]) => !ruled.has(name) && !MARKERS.has(name))
      .map(([name, places]) => `${name} (${places.join(', ')})`);
    expect(bare).toEqual([]);
  });

  it('the list of markers holds no name that is gone or has a rule by now', () => {
    expect([...MARKERS].filter((name) => !used.has(name) || ruled.has(name))).toEqual([]);
  });
});
