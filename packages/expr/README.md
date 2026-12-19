# @hmicraft/expr

The HmiCraft expression language: lexer, parser, compiler, evaluator, static checker and prop coercion. Spec: [06 Expressions](../../Docs/spec/06-expressions.md), with [02 § 2.2](../../Docs/spec/02-data-model.md#22-property-types) (prop types) and [05 § 5.15](../../Docs/spec/05-runtime-semantics.md#515-determinism) (determinism).

Pure, headless TypeScript. No DOM, no `eval`/`new Function`, no `Intl`. The only dependency is `@hmicraft/schema`, for types.

## Usage

```ts
import { check, coerce, compile, evaluate } from '@hmicraft/expr';

const compiled = compile('mapRange(data.vehicle.speed, 0, 240, -135, 135, true)');
if (!compiled.ok) throw compiled.error; // { code: 'expr.syntax', message, start, end }

const result = evaluate(compiled.expr, {
  root: (name) => roots[name], // undefined = not available here → expr.unknownName
  onDependency: (path) => deps.add(path), // 'data.vehicle.speed'
  translate: (key, args) => strings.format(key, args),
  locale: 'de-DE',
  random: (callIndex) => randomDraw(seed, ownerPath, 'rotation', callIndex, evalCount),
  utcOffsetMinutes: (epochMs) => hostClock.offsetAt(epochMs), // optional
});
// { ok: true, value: -85.5 } or { ok: false, error: { code: 'expr.divideByZero', … } }

coerce(result.value, getPropDef('rect', 'rotation')); // { ok, value } or expr.assign error
check('data.vehicle.sped', { roots, expected: { kind: 'number' } }); // diagnostics with ranges
```

### Editor services

```ts
import { complete, eventPayloadType, signatureHelp, FIXED_ROOT_TYPES } from '@hmicraft/expr';

const env = {
  roots: {
    ...FIXED_ROOT_TYPES, // theme, locale, screen, device (class values), time
    data: dataType, // declared field types
    param: { kind: 'object', fields: { label: { kind: 'string' } } },
    state: {
      kind: 'object',
      fields: { speedMode: { kind: 'string', values: ['normal', 'warning'] } },
    },
    event: eventPayloadType('swipe'), // 03 § 3.1 payload; { args } for custom events, { item } in repeaters
  },
  strings: { 'media.trackCount': '{n} tracks' }, // keys for t('…'), text for details/placeholders
  expected: exprTypeOfProp(propDef), // enum values are offered in result position
};
complete("state.speedMode == '", 20, env); // { from: 20, to: 20, items: [{ label: 'normal', insertText: "normal'", … }, …] }
signatureHelp('round(x, ', 9); // { name: 'round', signature: 'round(x: number, digits?: integer): number', activeParam: 1, parameters, documentation }
```

`complete` works on half-typed source: it tokenizes (the lexer never stops) and parses only the postfix chain left of the cursor's `.`, `[`, `==` or `!=` to infer its type. It offers roots, `PI`, functions (with signatures; `insertText` adds `(`) and keywords at an operand start; fields after `.`; known string values after `==`/`!=` and in result position (enums); string keys in `t('…')`, `{name}` placeholders in `t('key', { … })`, object keys in `x['…']`/`get(x, '…')`, and `formatTime`/`formatDuration` patterns. Nothing after a complete operand. Items are pre-filtered and ranked (prefix, case-insensitive prefix, word start, substring, fuzzy); `sortText` keeps that order. `[from, to)` covers the whole word or string content under the cursor; an unterminated string gets its closing quote.

`evaluate` never throws. `compile` fails only for syntax, length (4,096), nesting (64), unknown functions and wrong arity. `compiled.expr.constant` is true when the expression reads no root and no locale (`random()` alone is still constant, per 06 § 6.5).

## Layout

| File                    | What                                                                                          |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| `api.ts`                | The contract: `Value`, `EvalEnv`, `CheckEnv`, `ExprType`, results                             |
| `lexer.ts`, `parser.ts` | `tokenize` (never stops, for highlighting) and `parse` (AST with ranges, `ast.ts`)            |
| `printer.ts`            | `print(ast)`: minimal parentheses; `parse(print(ast))` round-trips                            |
| `compiler.ts`           | AST → closure tree, constant folding, dependency reporting, `evaluate`                        |
| `builtins.ts`           | Every function of 06 § 6.5, with signatures (`FUNCTION_SIGNATURES`) for autocomplete          |
| `checker.ts`            | `check`: static types (06 § 6.8), constant folding of pure calls, did-you-mean suggestions    |
| `complete.ts`           | `complete` and `signatureHelp` for expression fields (06 § 6.8)                               |
| `events.ts`             | `eventPayloadType` (03 § 3.1), `FIXED_ROOT_TYPES`, docs of roots and fields                   |
| `coerce.ts`             | `coerce`, `exprTypeOfProp` (06 § 6.6)                                                         |
| `decimal.ts`            | Exact half-away-from-zero rounding on the shortest decimal digits                             |
| `locales.ts`            | Number and date tables (en-US, en-GB, de-DE, fr-FR, es-ES, it-IT, ru-RU, ja-JP, zh-CN, ko-KR) |
| `datetime.ts`           | Calendar arithmetic for `formatTime`, `formatDuration`                                        |
| `color.ts`              | `#RRGGBBAA` parsing and OKLab mixing                                                          |
| `random.ts`             | `fnv1a32`, `mulberry32`, `randomDraw` (the 06 § 6.5 seed recipe, for hosts)                   |
| `plural.ts`             | P1: CLDR cardinal plural rules as fixed data (`pluralCategory`, `pluralCategories`)           |
| `message.ts`            | P1: string templates, `{name}` and plural blocks (`parseMessage`, `formatMessage`, 02 § 2.11) |

## Dependencies

`onDependency` receives the root plus the longest member chain read: `data.vehicle.speed`, `nodes.gauge.opacity`, `theme`. Computed indices become segments (`data.media.tracks[index].title` → `index`, `data.media.tracks.2.title`). A key that can't be a path segment (`data['a b']`, `data['x.y']`) ends the path there. Static chains are reported in full even when a value on the way is null. Chains are reported even when the evaluation then fails. `t`, `formatNumber` and `formatTime` report `locale`. The same path may be reported more than once.

## Determinism

- Numbers print with ECMAScript's shortest round-trip digits, expanded to plain decimals below 1e21.
- `round`, `fixed` and `formatNumber` round half away from zero **on those digits**: `fixed(1.005, 2)` is `"1.01"`.
- `formatNumber` and `formatTime` use built-in tables, never `Intl`. Lookup: exact tag, then the same language (`de-AT` → `de-DE`), then **en-US**.
- Plural forms (02 § 2.11, P1) use CLDR's cardinal rules as fixed data for about 200 languages, never `Intl.PluralRules` (`plural.test.ts` checks the table against the engine's ICU for every language it knows). Lookup: exact tag (only `pt-PT` has its own rules), then the language, then CLDR's root rules (`other` only). Operands come from all the shortest round-trip digits (no rounding to 3 fraction digits as `Intl` does); the compact exponent `e` is 0.
- Calendar fields use integer arithmetic. The time zone offset comes from `EvalEnv.utcOffsetMinutes`. Without it, the engine's local zone is used, which depends on the machine: inject it in tests and conformance runs.
- `sin`/`cos`/`tan` reduce degrees exactly, so `sin(180)` is `0` and `cos(60)` is `0.5`. Transcendental results and OKLab conversions may differ by engine within 1e-9 relative (05 § 5.15).

## Performance

Closures take only the environment and reuse per-call-site argument buffers. Static dependency paths are precomputed. Constant subtrees are folded at compile time. Number-only expressions allocate nothing; use `evaluateInto(expr, env, out)` to also reuse the result object. 5,000 evaluations of typical bindings take about 1 ms (`perf.test.ts`; the test allows 20 ms).

## Additions to the spec (pending spec update)

- `formatTime`: letters that are not tokens are copied literally; there is no escape syntax.
- `EvalEnv.utcOffsetMinutes` (optional) injects the host time zone.
- Error codes: `EXPR_ERROR_CODES` (`expr.syntax`, `expr.tooLong`, `expr.tooDeep`, `expr.unknownName`, `expr.unknownFunction`, `expr.unknownField` (warning), `expr.unknownValue` (warning), `expr.unknownKey` (warning), `expr.arity`, `expr.type`, `expr.index`, `expr.divideByZero`, `expr.argument`, `expr.assign`, `expr.internal`).
- `ExprType` strings may list their possible `values` (state names, themes, locales, enum values, `typeOf()`). Comparing such a value with another literal warns (`expr.unknownValue`); an enum prop rejects other literals and non-strings (`expr.assign`, at the offending `?:`/`??` branch when there is one); so does a color prop for non-color literal branches.
- `CheckEnv.strings` (optional): `t()` with an unknown literal key warns (`expr.unknownKey`).
- Plural forms (02 § 2.11 gives only the example): the ICU MessageFormat subset `{arg, plural, [offset:k] case {message} …}` with the cases `zero`, `one`, `two`, `few`, `many`, `other` (required) and `=<number>`; exact cases win; `#` shows the number minus the offset with `str()` (no digit grouping); the arg may be a number or a decimal string, anything else selects `other`; nested placeholders and plurals; no `select` and no apostrophe quoting (other braces are literal text, balanced inside a case). A malformed block leaves the template's plural text as written (only `{name}` placeholders are filled).
- Integer parameters with a fixed domain (`round`/`fixed`/`formatNumber` digits, `pad` width, `range` n) are checked statically; calls to pure built-ins with constant arguments are folded, so their runtime errors (`avg([])`, `lerp` length mismatch, …) show in the editor.
