/**
 * Prints an AST back to source with the fewest parentheses that keep its structure:
 * `parse(print(ast))` gives the same tree (up to ranges).
 */
import type { BinaryOperator, ExprNode } from './ast';

const BINARY_PRECEDENCE: Record<BinaryOperator, number> = {
  '??': 2,
  '||': 3,
  '&&': 4,
  '==': 5,
  '!=': 5,
  '<': 6,
  '<=': 6,
  '>': 6,
  '>=': 6,
  '+': 7,
  '-': 7,
  '*': 8,
  '/': 8,
  '%': 8,
};

const UNARY = 9;
const POSTFIX = 10;

function precedence(node: ExprNode): number {
  switch (node.type) {
    case 'Conditional':
      return 1;
    case 'Binary':
      return BINARY_PRECEDENCE[node.operator];
    case 'Unary':
      return UNARY;
    default:
      return POSTFIX;
  }
}

/** Quotes a string with single quotes, using only the escapes of 06 § 6.1. */
export function quoteString(value: string): string {
  let out = "'";
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    const ch = value[i] ?? '';
    if (ch === "'") out += "\\'";
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\t') out += '\\t';
    else if (c < 0x20 || c === 0x7f) out += `\\u${c.toString(16).toUpperCase().padStart(4, '0')}`;
    else out += ch;
  }
  return `${out}'`;
}

function wrap(node: ExprNode, min: number): string {
  const text = print(node);
  return precedence(node) < min ? `(${text})` : text;
}

/** Source text of an AST node (06 § 6.1). */
export function print(node: ExprNode): string {
  switch (node.type) {
    case 'NumberLiteral':
      return node.raw;
    case 'StringLiteral':
      return quoteString(node.value);
    case 'BooleanLiteral':
      return node.value ? 'true' : 'false';
    case 'NullLiteral':
      return 'null';
    case 'Identifier':
      return node.name;
    case 'Member':
      return `${wrap(node.object, POSTFIX)}.${node.property}`;
    case 'Index':
      return `${wrap(node.object, POSTFIX)}[${print(node.index)}]`;
    case 'Call':
      return `${node.callee}(${node.args.map(print).join(', ')})`;
    case 'Unary':
      return `${node.operator}${wrap(node.operand, UNARY)}`;
    case 'Binary': {
      const p = BINARY_PRECEDENCE[node.operator];
      return `${wrap(node.left, p)} ${node.operator} ${wrap(node.right, p + 1)}`;
    }
    case 'Conditional':
      return `${wrap(node.test, 2)} ? ${print(node.consequent)} : ${print(node.alternate)}`;
    case 'List':
      return `[${node.items.map(print).join(', ')}]`;
    case 'Object':
      return `{${node.entries.map((e) => ` ${e.key}: ${print(e.value)}`).join(',')}${node.entries.length > 0 ? ' ' : ''}}`;
  }
}
