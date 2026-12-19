/**
 * Syntax tree of the expression language (06 § 6.1). Every node carries its character range
 * `[start, end)` in the source. Parentheses produce no node of their own: the range of a node
 * that was written in parentheses excludes them, but the ranges of its parents include them.
 */

/** A character range `[start, end)` in the source. */
export interface SourceRange {
  readonly start: number;
  readonly end: number;
}

/** Binary operators, including the short-circuit ones (`??`, `||`, `&&`). */
export type BinaryOperator =
  '??' | '||' | '&&' | '==' | '!=' | '<' | '<=' | '>' | '>=' | '+' | '-' | '*' | '/' | '%';

export type UnaryOperator = '!' | '-';

export interface NumberLiteral extends SourceRange {
  readonly type: 'NumberLiteral';
  readonly value: number;
  /** The digits as written, e.g. `007.50`. */
  readonly raw: string;
}

export interface StringLiteral extends SourceRange {
  readonly type: 'StringLiteral';
  /** The decoded value (escapes resolved). */
  readonly value: string;
}

export interface BooleanLiteral extends SourceRange {
  readonly type: 'BooleanLiteral';
  readonly value: boolean;
}

export interface NullLiteral extends SourceRange {
  readonly type: 'NullLiteral';
}

/** A scope root (`data`, `self`, …) or the built-in constant `PI`. */
export interface Identifier extends SourceRange {
  readonly type: 'Identifier';
  readonly name: string;
}

/** `object.property`. The property name spans `[propertyStart, end)`. */
export interface MemberExpression extends SourceRange {
  readonly type: 'Member';
  readonly object: ExprNode;
  readonly property: string;
  readonly propertyStart: number;
}

/** `object[index]`. */
export interface IndexExpression extends SourceRange {
  readonly type: 'Index';
  readonly object: ExprNode;
  readonly index: ExprNode;
}

/** `callee(args…)`: always a built-in function called by bare name. Callee spans `[start, calleeEnd)`. */
export interface CallExpression extends SourceRange {
  readonly type: 'Call';
  readonly callee: string;
  readonly calleeEnd: number;
  readonly args: readonly ExprNode[];
}

export interface UnaryExpression extends SourceRange {
  readonly type: 'Unary';
  readonly operator: UnaryOperator;
  readonly operand: ExprNode;
}

/** A binary operation. The operator token starts at `operatorStart`. */
export interface BinaryExpression extends SourceRange {
  readonly type: 'Binary';
  readonly operator: BinaryOperator;
  readonly left: ExprNode;
  readonly right: ExprNode;
  readonly operatorStart: number;
}

export interface ConditionalExpression extends SourceRange {
  readonly type: 'Conditional';
  readonly test: ExprNode;
  readonly consequent: ExprNode;
  readonly alternate: ExprNode;
}

export interface ListExpression extends SourceRange {
  readonly type: 'List';
  readonly items: readonly ExprNode[];
}

/** One `key: value` entry of an object literal. The key spans `[start, keyEnd)`. */
export interface ObjectEntry extends SourceRange {
  readonly key: string;
  readonly keyEnd: number;
  readonly value: ExprNode;
}

export interface ObjectExpression extends SourceRange {
  readonly type: 'Object';
  readonly entries: readonly ObjectEntry[];
}

/** Any expression node. */
export type ExprNode =
  | NumberLiteral
  | StringLiteral
  | BooleanLiteral
  | NullLiteral
  | Identifier
  | MemberExpression
  | IndexExpression
  | CallExpression
  | UnaryExpression
  | BinaryExpression
  | ConditionalExpression
  | ListExpression
  | ObjectExpression;
