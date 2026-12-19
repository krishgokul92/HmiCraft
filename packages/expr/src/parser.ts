/**
 * Recursive-descent parser for the grammar of 06 § 6.1. Produces an `ExprNode` tree with source
 * ranges, or one `ExprError` with a precise range.
 */
import type { ExprError } from './api';
import type { BinaryOperator, ExprNode, ObjectEntry, UnaryOperator } from './ast';
import { EXPR_ERROR_CODES, Failure, toExprError } from './errors';
import { tokenize, type Token } from './lexer';

/** Maximum source length in characters (06 § 6.1). */
export const MAX_EXPRESSION_LENGTH = 4096;
/** Maximum nesting depth (06 § 6.1): brackets, calls, unary operators and `?:` branches. */
export const MAX_NESTING_DEPTH = 64;

export type ParseResult = { ok: true; ast: ExprNode } | { ok: false; error: ExprError };

/** Binary precedence levels, loosest first (06 § 6.1: Nullish … Multiplicative). */
const BINARY_LEVELS: readonly (readonly BinaryOperator[])[] = [
  ['??'],
  ['||'],
  ['&&'],
  ['==', '!='],
  ['<', '<=', '>', '>='],
  ['+', '-'],
  ['*', '/', '%'],
];

/**
 * Parses an expression (06 § 6.1). Never throws. Errors are `expr.syntax` (with the range of
 * the offending token), `expr.tooLong` or `expr.tooDeep`.
 */
export function parse(source: string): ParseResult {
  if (source.length > MAX_EXPRESSION_LENGTH) {
    return {
      ok: false,
      error: {
        code: EXPR_ERROR_CODES.tooLong,
        message: `Expression is longer than ${MAX_EXPRESSION_LENGTH} characters`,
        start: MAX_EXPRESSION_LENGTH,
        end: source.length,
      },
    };
  }
  try {
    const parser = new Parser(source, tokenize(source));
    return { ok: true, ast: parser.parseTop() };
  } catch (caught) {
    return { ok: false, error: toExprError(caught, source) };
  }
}

function describe(token: Token): string {
  switch (token.kind) {
    case 'eof':
      return 'end of expression';
    case 'string':
      return 'a string';
    case 'number':
      return `number ${String(token.value)}`;
    case 'identifier':
      return `name '${String(token.value)}'`;
    default:
      return `'${String(token.value)}'`;
  }
}

class Parser {
  private index = 0;
  private depth = 0;
  /** End of the last consumed token. */
  private lastEnd = 0;

  constructor(
    private readonly source: string,
    private readonly tokens: readonly Token[],
  ) {}

  parseTop(): ExprNode {
    const node = this.parseConditional();
    const token = this.peek();
    if (token.kind !== 'eof') {
      throw this.fail(
        token.kind === 'punctuation' && token.value === ')'
          ? "Unmatched ')'"
          : `Expected an operator or the end of the expression, found ${describe(token)}`,
        token,
      );
    }
    return node;
  }

  // ---------------------------------------------------------------- token helpers

  private peek(): Token {
    const token = this.tokens[this.index] ?? this.tokens[this.tokens.length - 1];
    if (token === undefined) throw new Failure(EXPR_ERROR_CODES.syntax, 'Empty token list', 0, 0);
    if (token.error !== null) {
      const e = token.error;
      throw new Failure(EXPR_ERROR_CODES.syntax, e.message, e.start, e.end);
    }
    return token;
  }

  private next(): Token {
    const token = this.peek();
    if (token.kind !== 'eof') this.index++;
    this.lastEnd = token.end;
    return token;
  }

  private is(token: Token, text: string): boolean {
    return (token.kind === 'operator' || token.kind === 'punctuation') && token.value === text;
  }

  private eat(text: string): Token | null {
    const token = this.peek();
    if (!this.is(token, text)) return null;
    return this.next();
  }

  private expect(text: string, context: string): Token {
    const token = this.peek();
    if (!this.is(token, text)) {
      throw this.fail(`Expected '${text}' ${context}, found ${describe(token)}`, token);
    }
    return this.next();
  }

  private fail(message: string, token: Token): Failure {
    return new Failure(EXPR_ERROR_CODES.syntax, message, token.start, token.end);
  }

  private enter(token: Token): void {
    this.depth++;
    if (this.depth > MAX_NESTING_DEPTH) {
      throw new Failure(
        EXPR_ERROR_CODES.tooDeep,
        `Expression is nested more than ${MAX_NESTING_DEPTH} levels deep`,
        token.start,
        token.end,
      );
    }
  }

  private leave(): void {
    this.depth--;
  }

  // ---------------------------------------------------------------- grammar

  /** A nested Expression: counts one nesting level, attributed to `opener` in errors. */
  private parseNested(opener: Token = this.peek()): ExprNode {
    this.enter(opener);
    const node = this.parseConditional();
    this.leave();
    return node;
  }

  /** Conditional = Nullish [ "?" Expression ":" Expression ]. */
  private parseConditional(): ExprNode {
    const start = this.peek().start;
    const test = this.parseBinary(0);
    if (this.eat('?') === null) return test;
    const consequent = this.parseNested();
    this.expect(':', "after the '?' branch of a conditional");
    const alternate = this.parseNested();
    return { type: 'Conditional', test, consequent, alternate, start, end: this.lastEnd };
  }

  /** Nullish … Multiplicative: left-associative binary levels. */
  private parseBinary(level: number): ExprNode {
    const operators = BINARY_LEVELS[level];
    if (operators === undefined) return this.parseUnary();
    const start = this.peek().start;
    let left = this.parseBinary(level + 1);
    for (;;) {
      const token = this.peek();
      if (token.kind !== 'operator') break;
      const operator = operators.find((op) => op === token.value);
      if (operator === undefined) break;
      this.next();
      const right = this.parseBinary(level + 1);
      left = {
        type: 'Binary',
        operator,
        left,
        right,
        operatorStart: token.start,
        start,
        end: this.lastEnd,
      };
    }
    return left;
  }

  /** Unary = ( "!" | "-" ) Unary | Postfix. */
  private parseUnary(): ExprNode {
    const token = this.peek();
    if (this.is(token, '!') || this.is(token, '-')) {
      this.next();
      this.enter(token);
      const operand = this.parseUnary();
      this.leave();
      return {
        type: 'Unary',
        operator: token.value as UnaryOperator,
        operand,
        start: token.start,
        end: this.lastEnd,
      };
    }
    if (this.is(token, '+')) throw this.fail("Unary '+' is not supported", token);
    return this.parsePostfix();
  }

  /** Postfix = Primary { "." Identifier | "[" Expression "]" }. */
  private parsePostfix(): ExprNode {
    const start = this.peek().start;
    let node = this.parsePrimary();
    for (;;) {
      const token = this.peek();
      if (this.is(token, '.')) {
        this.next();
        const name = this.peek();
        if (name.kind !== 'identifier' && name.kind !== 'keyword') {
          throw this.fail(`Expected a property name after '.', found ${describe(name)}`, name);
        }
        this.next();
        node = {
          type: 'Member',
          object: node,
          property: String(name.value),
          propertyStart: name.start,
          start,
          end: name.end,
        };
      } else if (this.is(token, '[')) {
        this.next();
        const index = this.parseNested(token);
        this.expect(']', 'to close the index');
        node = { type: 'Index', object: node, index, start, end: this.lastEnd };
      } else if (this.is(token, '(')) {
        throw new Failure(
          EXPR_ERROR_CODES.syntax,
          'Only built-in functions can be called, and only by bare name (e.g. round(x))',
          start,
          token.end,
        );
      } else {
        return node;
      }
    }
  }

  /** Primary = Number | String | true | false | null | Call | Identifier | ( Expr ) | List | Object. */
  private parsePrimary(): ExprNode {
    const token = this.peek();
    const { start, end } = token;
    switch (token.kind) {
      case 'number':
        this.next();
        return {
          type: 'NumberLiteral',
          value: Number(token.value),
          raw: this.source.slice(start, end),
          start,
          end,
        };
      case 'string':
        this.next();
        return { type: 'StringLiteral', value: String(token.value), start, end };
      case 'keyword':
        this.next();
        if (token.value === 'null') return { type: 'NullLiteral', start, end };
        return { type: 'BooleanLiteral', value: token.value === 'true', start, end };
      case 'identifier': {
        this.next();
        const name = String(token.value);
        if (this.is(this.peek(), '(')) return this.parseCall(name, token);
        return { type: 'Identifier', name, start, end };
      }
      case 'punctuation':
        if (token.value === '(') {
          this.next();
          const inner = this.parseNested(token);
          this.expect(')', "to close '('");
          return inner;
        }
        if (token.value === '[') return this.parseList();
        if (token.value === '{') return this.parseObject();
        break;
      default:
        break;
    }
    throw this.fail(`Expected an expression, found ${describe(token)}`, token);
  }

  /** Call = Identifier "(" [ Expression { "," Expression } ] ")". */
  private parseCall(callee: string, name: Token): ExprNode {
    const open = this.next();
    this.enter(open);
    const args: ExprNode[] = [];
    if (this.eat(')') === null) {
      for (;;) {
        args.push(this.parseConditional());
        if (this.eat(',') !== null) continue;
        this.expect(')', `to close the call to ${callee}()`);
        break;
      }
    }
    this.leave();
    return {
      type: 'Call',
      callee,
      calleeEnd: name.end,
      args,
      start: name.start,
      end: this.lastEnd,
    };
  }

  /** List = "[" [ Expression { "," Expression } ] "]". */
  private parseList(): ExprNode {
    const open = this.next();
    this.enter(open);
    const items: ExprNode[] = [];
    if (this.eat(']') === null) {
      for (;;) {
        items.push(this.parseConditional());
        if (this.eat(',') !== null) continue;
        this.expect(']', 'to close the list');
        break;
      }
    }
    this.leave();
    return { type: 'List', items, start: open.start, end: this.lastEnd };
  }

  /** Object = "{" [ Identifier ":" Expression { "," Identifier ":" Expression } ] "}". */
  private parseObject(): ExprNode {
    const open = this.next();
    this.enter(open);
    const entries: ObjectEntry[] = [];
    const seen = new Set<string>();
    if (this.eat('}') === null) {
      for (;;) {
        const keyToken = this.peek();
        if (keyToken.kind !== 'identifier' && keyToken.kind !== 'keyword') {
          throw this.fail(`Expected a key name, found ${describe(keyToken)}`, keyToken);
        }
        this.next();
        const key = String(keyToken.value);
        if (seen.has(key)) throw this.fail(`Duplicate key '${key}'`, keyToken);
        seen.add(key);
        this.expect(':', `after the key '${key}'`);
        const value = this.parseConditional();
        entries.push({
          key,
          keyEnd: keyToken.end,
          value,
          start: keyToken.start,
          end: this.lastEnd,
        });
        if (this.eat(',') !== null) continue;
        this.expect('}', 'to close the object');
        break;
      }
    }
    this.leave();
    return { type: 'Object', entries, start: open.start, end: this.lastEnd };
  }
}
