# @hmicraft/schema

JSON Schemas, `props.json` and generated TypeScript types for HmiCraft documents. Spec: [02 Data model](../../Docs/spec/02-data-model.md), [03 Behavior model](../../Docs/spec/03-behavior-model.md), [04 Project format](../../Docs/spec/04-project-format.md).

Pure TypeScript, no DOM. Safe to use from `model`, `runtime-core` and the editor.

## Layout

| Path                             | What                                                                                                                                                       |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `props.json`                     | **Single source** of node types, props (type, default, enum values, range, priority, interpolation), behavior configs, keyed overrides and object defaults |
| `schemas/<kind>.schema.json`     | Hand-written JSON Schema 2020-12 per document kind: `project`, `screen`, `component`, `scene3d`, `tokens`, `strings`, `data`, `asset`, `bundle`            |
| `schemas/common.schema.json`     | Ids, primitive types (color, paint, size…), value kinds (`$token`, `$t`, `$bind`), easing, transitions, editor metadata                                    |
| `schemas/logic.schema.json`      | Triggers, actions, state groups, animations                                                                                                                |
| `schemas/node.schema.json`       | **Generated** from `props.json`: every node type, its props, behavior configs                                                                              |
| `schemas/props-file.schema.json` | Schema of `props.json` itself                                                                                                                              |
| `src/generated/`                 | **Generated** TypeScript types and `props.json` as a typed module                                                                                          |
| `fixtures/{valid,invalid}/`      | Test documents; `invalid/expected.json` lists the problems each must produce                                                                               |

Every schema `$id` is `urn:hmicraft:schema:<kind>:1`. Schemas hold no defaults: defaults live only in `props.json` (04 § 4.7).

## Usage

```ts
import { createValidator, getPropDefault, getCanonicalPropOrder } from '@hmicraft/schema';

const validator = createValidator(); // compile once, reuse
const problems = validator.validate(doc); // picks the schema from doc.format
// [{ severity, code, message, docId?, nodeId?, path }]  path is a JSON Pointer

getPropDefault('rect', 'fill'); // "#D9D9D9FF"
getPropDefault('navigator', 'clip'); // true (type-specific override)
getCanonicalPropOrder('text'); // serialization order (04 § 4.4)
```

Problem codes are stable strings (`PROBLEM_CODES`), e.g. `schema.required`, `schema.unknownProp` (a warning, so files from newer minor versions still load), `schema.unknownNodeType`, `semantic.duplicateNodeId`, `format.unsupportedVersion`. Reference problems use the `ref.*` prefix, like the model's (`ref.unknownState`; 10 § 10.5 question 9).

SVG path data (02 § 2.6.7 `path.d`, P1) has one reader for every package: `parsePathData` (SVG 2
grammar and error rule: the commands before the first error are kept), normalized to absolute
`M`/`L`/`C`/`Q`/`Z` (arcs become cubics), plus `pathBounds` (exact curve extrema),
`transformPath` and `formatPathData`. Untrusted data is cut at `MAX_PATH_DATA_LENGTH` characters
and `MAX_PATH_COMMANDS` commands.

## Change a prop or a schema

1. Edit `props.json` or a hand-written schema.
2. Run `pnpm codegen` (from the repo root) to regenerate `schemas/node.schema.json` and `src/generated/`.
3. Run the tests. A test fails if the generated files are stale.

## Notes

- The spec places these files under `packages/schema/v1/` (04 § 4.7). They live in `schemas/` and the package root instead; the `:1` in every `$id` carries the version.
- Unknown fields and props are **warnings** (`schema.unknownKey`, `schema.unknownProp`), because newer minor versions may add them (04 § 4.4 rule 6). Everything else in layer 2 is an error.
- Validation covers layer 2 (schema) plus the within-document parts of layers 3–4: duplicate node ids and names, duplicate state group/animation/state names, unknown state names, draggable `axis: "both"` outside move mode. Cross-document references, expressions and budgets belong to `model`.
- Defaults the spec does not state are marked `"Not stated in the spec; assumed …"` in `props.json` notes.
