/** Reading expressions for the client demo (07 § 7.25): what a field is compared with and mapped from. */
import { parse, type ExprNode } from '@hmicraft/expr';

const asts = new Map<string, ExprNode | null>();
export function astOf(source: string): ExprNode | null {
  let ast = asts.get(source);
  if (ast === undefined) {
    const parsed = parse(source);
    ast = parsed.ok ? parsed.ast : null;
    if (asts.size > 20_000) asts.clear();
    asts.set(source, ast);
  }
  return ast;
}

/** `data.car.speed` or `param.speed`, also as `data.car.speed ?? 0`; else null. */
export function pathOf(n: ExprNode): string | null {
  if (n.type === 'Binary' && n.operator === '??') return pathOf(n.left);
  const out: string[] = [];
  let at: ExprNode = n;
  while (at.type === 'Member') {
    out.unshift(at.property);
    at = at.object;
  }
  if (at.type !== 'Identifier' || (at.name !== 'data' && at.name !== 'param')) return null;
  return out.length === 0 ? null : [at.name, ...out].join('.');
}
