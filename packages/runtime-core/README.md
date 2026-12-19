# @hmicraft/runtime-core

What HmiCraft's players share ([09 § 9.3](../../Docs/spec/09-architecture.md#93-key-interfaces)).
Pure TypeScript: no DOM, no drawing, no wall clock.

- **Interfaces.** `Player` (`player.ts`) is what the editor, Play and the player pages ask of a
  player; `RenderBackend` (`backend.ts`) is what a player asks of a drawing. The player is the
  engine's logic (`@hmicraft/logic-native`), the drawing the engine's (`@hmicraft/renderer-native`).
- **A stand-in drawing for tests**, `NullRenderBackend`: it keeps the tree it is given, checks it,
  and measures text with fixed metrics, so the logic is testable without a GPU.
- **Helpers** the editor, the deploy tool and the player pages share: CSV parsing and sequences
  (02 § 2.13), easing and springs (03 § 3.5), path data and natural sizes (02 § 2.6.7), font
  fallback (02 § 2.11), 3D matrices and rays, JSON patches, bundle indexes, feed types (08 § 8.5).
- **The behavior-test runner** (`@hmicraft/runtime-core/conformance`): plays every fixture of
  `conformance/` on a player it is given and compares with `expected.json`; and the helpers of tests
  (`@hmicraft/runtime-core/test-utils`).

The logic of version 1 (TypeScript, about 28,000 lines) lived here until stage 7 of
[Docs/plans/native-engine.md](../../Docs/plans/native-engine.md); it stays in git.

```sh
corepack pnpm --filter @hmicraft/runtime-core run typecheck
corepack pnpm --filter @hmicraft/runtime-core test
```
