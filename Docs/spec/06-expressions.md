# 6. Expression language

Expressions appear in `$bind` values, trigger `when` conditions, state `auto` rules, repeater `itemParams`/`itemKey` and `if` actions. The language is deliberately small:

- **Pure and total.** No assignment, loops, user functions or I/O. Every evaluation terminates.
- **Safe.** It is parsed and interpreted by HmiCraft and **never** passed to JavaScript `eval`/`Function`.
- **Portable.** Its semantics are defined here so a v2 native runtime can implement it identically.
- **Familiar.** The syntax is a JavaScript-like subset.

## 6.1 Grammar (EBNF)

```ebnf
Expression     = Conditional ;
Conditional    = Nullish [ "?" Expression ":" Expression ] ;
Nullish        = Or { "??" Or } ;
Or             = And { "||" And } ;
And            = Equality { "&&" Equality } ;
Equality       = Relational { ( "==" | "!=" ) Relational } ;
Relational     = Additive { ( "<" | "<=" | ">" | ">=" ) Additive } ;
Additive       = Multiplicative { ( "+" | "-" ) Multiplicative } ;
Multiplicative = Unary { ( "*" | "/" | "%" ) Unary } ;
Unary          = ( "!" | "-" ) Unary | Postfix ;
Postfix        = Primary { "." Identifier | "[" Expression "]" } ;
Primary        = Number | String | "true" | "false" | "null"
               | Call | Identifier | "(" Expression ")" | List | Object ;
Call           = Identifier "(" [ Expression { "," Expression } ] ")" ;
List           = "[" [ Expression { "," Expression } ] "]" ;
Object         = "{" [ Identifier ":" Expression { "," Identifier ":" Expression } ] "}" ;
Number         = Digit { Digit } [ "." Digit { Digit } ] ;
String         = "'" { Char | Escape } "'" | '"' { Char | Escape } '"' ;
Escape         = "\\" ( "'" | '"' | "\\" | "n" | "t" | "u" Hex Hex Hex Hex ) ;
Identifier     = ( Letter | "_" ) { Letter | Digit | "_" } ;
```

- Whitespace is insignificant.
- Only built-in functions (§6.5) can be called, and only by bare name. `a.b()` is a parse error.
- Maximum expression length is 4,096 characters; maximum nesting depth is 64.

## 6.2 Types

| Type | Notes |
|---|---|
| `number` | IEEE-754 double |
| `string` | UTF-16. **Colors are strings** in `#RRGGBBAA` form. |
| `boolean` | |
| `null` | Missing values |
| `list` | Immutable array. **Vectors are lists** (`[x, y, z]`). |
| `object` | Immutable string-keyed map |

**Truthiness** (for `!`, `&&`, `||`, `?:`, `when` and `auto` rules): `false`, `null`, `0`, `NaN` and `""` are falsy; everything else is truthy. `&&` and `||` short-circuit and always return a **boolean**. For defaults, use `??`.

## 6.3 Operators

| Operator | Operands | Result / rule |
|---|---|---|
| `+` | number + number | Sum |
| `+` | either side a string | Concatenation; the other side is converted with `str()` |
| `-` `*` | numbers | |
| `/` | numbers | A zero divisor is an **error** |
| `%` | numbers | Remainder with the dividend's sign; a zero divisor is an error |
| `<` `<=` `>` `>=` | two numbers or two strings | Strings compare by UTF-16 code units. Mixed types are an error. |
| `==` `!=` | primitives | Strict: no type coercion, `null == null` is true. Comparing lists/objects is an error. |
| `??` | any | Left side unless it is `null` |
| `!` | any | Boolean negation of truthiness |
| unary `-` | number | |
| `a.b` | object | Key lookup; a missing key gives `null`. On `null`, gives `null` (optional chaining by default). |
| `a[i]` | list + integer | Element. Out of range gives `null`; a non-integer index is an error. |
| `a[k]` | object + string | Key lookup |

Arithmetic or comparison on `null` is an **error**. Use `??` or `coalesce()` to supply defaults.

## 6.4 Scope

| Name | Available in | Value |
|---|---|---|
| `data` | everywhere | The global data tree ([02 § 2.13](02-data-model.md#213-data-sources)) |
| `param` | components, scenes, screens | The host instance's params |
| `item`, `index` | `itemParams`, `itemKey` | The current list element and its 0-based index |
| `self` | node props; triggers on a node | The node's props: authored props, plus read-only runtime props ([02 § 2.7](02-data-model.md#27-runtime-props)) |
| `parent` | node props | The parent node's props (within the same document) |
| `nodes.<name>` | anywhere in the document | Props of the named node in the same document. Renaming a node (P1 refactoring) rewrites `nodes.<old>` and `nodes['<old>']` in that document's expressions, in one undo step; nothing is rewritten while another node still has the old name. |
| `state.<group>` | anywhere in the document | Current state name of that group (string) |
| `theme`, `locale` | everywhere | Active theme / locale name |
| `screen.width`, `screen.height` | everywhere | Root navigator size in design px |
| `device.id`, `device.class` | everywhere | Active device profile |
| `time.now` | everywhere | Host wall-clock, epoch ms. Updates **once per second**. On the editor's canvas it stays at 10:24 of the day. |
| `time.ms` | everywhere | Virtual ms since Play start (follows pause and time scale). Updates **every step**. |
| `event` | trigger `when`; action arguments | Event payload ([03 § 3.1](03-behavior-model.md#31-events)) |
| `PI` | everywhere | π |

**Reading node props** (`self`, `parent`, `nodes.*`) covers the props of the node's type and the read-only runtime ones (`layoutWidth`, `layoutHeight`, `pressed`, …); another name reads `null`, and for `nodes.*` the checker warns (`expr.unknownField`). It returns the prop's **displayed value at the end of the previous step**. Data, params, items, states, theme, locale and time are **current** values. Consequences:

- Bindings that read each other can never form an evaluation cycle. A loop becomes one-frame-delayed feedback, which is visible but never hangs.
- `self.opacity` inside the binding for `opacity` is legal. It reads the previous value.

**Evaluation order in phase 5** ([05 § 5.3](05-runtime-semantics.md#53-frame-loop)) is tree order, parent first. An instance's params are evaluated (in the parent's scope) before anything inside the instance.

## 6.5 Built-in functions

All functions are pure. Angles are in **degrees**, matching the `rotation` props. A call with the wrong argument types or count is an error.

### Math

| Function | Notes |
|---|---|
| `abs(x)`, `sign(x)`, `floor(x)`, `ceil(x)`, `trunc(x)`, `sqrt(x)`, `exp(x)`, `log(x)` | |
| `round(x, digits = 0)` | Rounds half away from zero |
| `min(a, b, …)`, `max(a, b, …)` | At least 1 argument |
| `clamp(x, lo, hi)` | |
| `pow(x, y)` | |
| `sin(deg)`, `cos(deg)`, `tan(deg)`, `atan2(y, x)` | `atan2` returns degrees |
| `lerp(a, b, t)` | Numbers, or equal-length number lists |
| `mapRange(v, inMin, inMax, outMin, outMax, clampOut = false)` | Linear map. `inMin == inMax` is an error. |
| `smoothstep(e0, e1, x)` | |
| `random()` | Deterministic uniform value in [0, 1) (see below) |

**`random()` determinism.** Each call yields one mulberry32 draw from a seed formed by FNV-1a (32-bit, over UTF-8) of these parts joined with `|`:

1. the session seed (`project.settings.randomSeed`, or the player's `seed` option),
2. the global path of the node or instance owning the expression ([05 § 5.17](05-runtime-semantics.md#517-instance-and-node-paths)),
3. the prop key or expression site (e.g. `when`, `itemParams.title`),
4. the call's index within the expression,
5. how many times that expression has been evaluated.

The same session therefore always gives the same sequence. A binding whose only dependency is `random()` is evaluated once.

### Text and formatting

| Function | Notes |
|---|---|
| `str(x)` | Numbers use the shortest round-trip form without exponent (for \|x\| < 1e21); `true`/`false`; `null` → `""`; lists/objects → JSON |
| `fixed(x, digits)` | Exactly `digits` decimals, rounded half away from zero, `.` as separator |
| `formatNumber(x, digits = 0, grouping = true)` | Uses the active locale's decimal and group separators |
| `pad(x, width, char = "0")` | Left-pads `str(x)` |
| `format(pattern, a0, a1, …)` | Replaces `{0}`, `{1}`… with `str(aN)` |
| `upper(s)`, `lower(s)`, `len(s)`, `substr(s, start, length?)` | `len` also accepts lists |
| `contains(hay, needle)` | Substring test, or list membership |
| `join(list, sep)` | |
| `t(key, args = {})` | Localized string ([02 § 2.11](02-data-model.md#211-localization)). Reactive to the locale. |
| `formatTime(epochMs, pattern)` | Tokens: `HH` `H` `hh` `h` `mm` `ss` `A` (AM/PM), `D` `DD` `ddd` `dddd` `M` `MM` (numeric month) `MMM` `MMMM` `YYYY`. Other characters are copied as written. Names come from the active locale. Uses the host's local time zone, which the player receives from its host (so conformance runs can fix it). |
| `formatDuration(ms, pattern = "m:ss")` | Tokens: `h` `hh` `m` `mm` `s` `ss` |

### Color

| Function | Notes |
|---|---|
| `rgba(r, g, b, a = 1)` | r/g/b 0–255, a 0–1; returns `#RRGGBBAA` |
| `mix(c1, c2, t)` | Mix in OKLab |
| `withAlpha(c, a)` | |
| `lighten(c, amount)`, `darken(c, amount)` | Adds/subtracts `amount` (0–1) from OKLab lightness |

### Lists and objects

| Function | Notes |
|---|---|
| `count(list)` | |
| `at(list, i)` | Negative `i` counts from the end |
| `first(list)`, `last(list)` | `null` if the list is empty |
| `slice(list, start, end?)` | |
| `indexOf(list, value)` | −1 if absent; primitives only |
| `sum(list)`, `avg(list)` | Numbers only; `avg([])` is an error |
| `get(obj, key, default = null)`, `has(obj, key)` | |
| `range(n)` | `[0, 1, …, n−1]`; n ≤ 10,000 |

### Misc

| Function | Notes |
|---|---|
| `coalesce(a, b, …)` | First non-null argument |
| `typeOf(x)` | `"number"`, `"string"`, `"boolean"`, `"null"`, `"list"` or `"object"` |

`map`/`filter`/`sortBy` with lambda arguments (`x => …`) are **P2**.

## 6.6 Assigning results to props

When a binding's result is assigned to a prop of a given type:

| Prop type | Accepted results |
|---|---|
| number | number |
| integer | number (rounded half away from zero) |
| boolean | any (truthiness), so `null` is `false`. A prop that gets `null` shows its `fallback` if it has one |
| string / text | any; non-strings go through `str()`, and `null` is an empty text. A text prop that gets `null` shows its `fallback` if it has one |
| color | string matching `#RGB`, `#RRGGBB` or `#RRGGBBAA` (case-insensitive) |
| paint | color string, or an object shaped like a gradient ([02 § 2.6.2](02-data-model.md#262-paint)) |
| vec2 / vec3 | list of 2 / 3 numbers |
| corners / insets | number, or a list of 4 numbers |
| size | number, `"hug"` or `"fill"` |
| enum | string that is a member of the enum |
| assetRef / docRef | string id of the right kind; `null` where the prop is nullable |
| list / object | list / object |

Anything else is a **binding error**. The prop shows its `fallback`, or else what [05 § 5.2](05-runtime-semantics.md#52-property-resolution) says under *Without a value*.

## 6.7 Dependency tracking

- Each expression is parsed once into an AST and compiled to a closure tree.
- While evaluating, the runtime records every dependency it reads: data paths, `param.*`, `item`, `state.*`, `theme`, `locale`, `time.now`, `time.ms`, and node props.
- The expression is re-evaluated in phase 5 of any step where a recorded dependency changed. Dependencies are re-recorded on every evaluation, so the branches of `?:` are tracked dynamically.
- **A write to a data path** marks that path, all its ancestors and all its descendants as changed. So a binding on `data.media.tracks` updates when `data.media.tracks.3.favorite` is written.
- **Paths in `setData`** use dot syntax with numeric list indices (`data.media.tracks.3.favorite`). They may be computed: `{"$bind": "'data.media.tracks.' + event.index + '.favorite'"}`.

**Performance budget.** 5,000 binding evaluations within ≤ 2 ms on the reference laptop. Evaluating number-only expressions must not allocate.

## 6.8 Static checking in the editor

The editor type-checks expressions while they are typed. It uses:

- the declared types of data fields and params,
- the prop types from `props.json`,
- the function signatures above,
- inferred element types for lists (from the first element of the list's `value` or `designValue`).

Errors show inline and in Problems. They include unknown names, wrong arity, impossible types, and results that can't be assigned to the prop's type. Expressions whose type can't be inferred are accepted, and are checked at runtime.

Autocomplete offers scope roots, data paths, params, node names, state groups, function names with their signatures, and string keys inside `t('…')`.

## 6.9 Examples

| Purpose | Expression |
|---|---|
| Speed text | `fixed(data.vehicle.speed, 0)` |
| Gauge needle rotation | `mapRange(data.vehicle.speed, 0, 240, -135, 135, true)` |
| Warning rule | `data.vehicle.speed > 120 && data.vehicle.gear != 'R'` |
| Clock | `formatTime(time.now, locale == 'en-US' ? 'h:mm A' : 'HH:mm')` |
| Track count | `t('media.trackCount', { n: count(data.media.tracks) })` |
| Selected row | `index == data.media.currentIndex` |
| Range text | `format('{0} km', formatNumber(data.vehicle.rangeKm))` |
| Fallback | `data.media.current.title ?? t('media.nothingPlaying')` |
| Slider thumb x | `mapRange(nodes.track.value, 0, 100, 0, nodes.track.layoutWidth - self.layoutWidth)` |
| Battery color | `data.ev.soc < 20 ? '#FF3B30FF' : mix('#F5C400FF', '#34C759FF', data.ev.soc / 100)` |
