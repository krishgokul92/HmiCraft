# HmiCraft v1 — Specification

HmiCraft is a desktop editor for designing **interactive 2D + basic 3D HMI prototypes** (automotive clusters, center displays, industrial panels) without writing code. Prototypes run in a built-in Play mode that uses the same engine as the design canvas.

This folder is the build specification. Use it as the single source of truth when implementing. HmiCraft's formats, names and structure are its own ([01, "Originality rules"](01-product.md#originality-rules)).

## Documents

| # | File | What it defines |
|---|---|---|
| 1 | [01-product.md](01-product.md) | Vision, users, goals, non-goals, scope by priority, success metrics |
| 2 | [02-data-model.md](02-data-model.md) | Documents, nodes, every node type and its properties, value kinds, components, themes, locales, assets, data sources, 3D scenes |
| 3 | [03-behavior-model.md](03-behavior-model.md) | Events, triggers, actions, state groups, animations, navigation, overlays |
| 4 | [04-project-format.md](04-project-format.md) | Folder layout, file formats with full examples, IDs, serialization, versioning, validation |
| 5 | [05-runtime-semantics.md](05-runtime-semantics.md) | Frame loop, property resolution, layout, transitions, input, data simulation, 3D rendering, errors |
| 6 | [06-expressions.md](06-expressions.md) | Binding expression language: grammar, types, scope, functions, dependency tracking |
| 7 | [07-editor-ux.md](07-editor-ux.md) | Editor window, panels, modes, workflows, shortcuts, undo, autosave |
| 8 | [08-preview-and-protocol.md](08-preview-and-protocol.md) | Play mode, on-device preview, editor↔player protocol, web export |
| 9 | [09-architecture.md](09-architecture.md) | Tech stack, repo layout, packages, key interfaces, testing, non-functional requirements, security |
| 10 | [10-roadmap.md](10-roadmap.md) | Milestones with exit criteria, golden demo, acceptance checklist, open questions, v2 outlook |
| 11 | [11-agent.md](11-agent.md) | Claude in HmiCraft: the local link for Claude Code and the chat panel, their tools, edits, pictures and Play runs, setup, key and spending, reference pictures, memory, knowledge and harness |
| 12 | [12-native-package.md](12-native-package.md) | The file that the native C++ engine plays: what it holds and how it is checked |

Read in order the first time. When implementing a feature, read its section in 02/03 (what it is), 05/06 (how it behaves), and 07 (how users edit it).

## Decisions already made

| Decision | Choice | Source |
|---|---|---|
| v1 scope | Prototyping tool with built-in Play mode. Deployment as integration kits in source for a car's software team (2026-12-19, [deployment plan](../plans/deployment-and-can.md)); no ready-built or certified target runtime in v1. | User |
| Targets | Kits for QNX (instrument cluster) and Android (infotainment), and for other platforms through a coding agent; Windows as a PC demo (2026-12-19). Device profiles, performance budgets and browser-based on-device preview (P1) as before. Ready-built runtimes for targets are v2. | User |
| Editor stack | TypeScript + React, packaged with Tauri 2 (Windows, macOS, Linux). Rust only for OS services. | User |
| 3D | 2D + basic 3D: glTF models, PBR materials, lights, cameras, environment maps, glTF animation clips. No shader authoring, particles or render passes. | User |
| Project format | Human-readable JSON, one document per file, validated by JSON Schema, diff- and merge-friendly | Spec |
| Rendering | One C++ engine, **Artz**, draws 2D and 3D on one context, natively on a target and as WebAssembly in the editor and the player pages ([Docs/plans/native-engine.md](../plans/native-engine.md)). Version 1 drew with PixiJS and three.js. | Spec |
| Layout | Absolute with constraints, and Stack (flexbox via Yoga) in P0. Grid in P1. | Spec |
| Logic | No-code: state groups, triggers and actions, plus a small side-effect-free expression language for bindings. No scripting in v1. | Spec |
| Engine portability | The engine's logic is C++ with no DOM or drawing dependency, the same in the editor (WebAssembly) and on a target. It is backed by the conformance fixture suite. Version 1's logic was TypeScript (`runtime-core`). | Spec |
| Privacy | Offline-first. No account, no telemetry. No network traffic unless the user enables device preview, a data feed, or (opt-in) update checks. The Claude link (off by default) listens on this computer only; Claude Code, a separate program, sends what it reads to Anthropic. The Claude panel sends messages to Anthropic once the user has stored an API key and presses Send. | Spec |

## Priority legend

- **P0** — must ship in v1.
- **P1** — should ship in v1. Cut only to protect the schedule.
- **P2** — planned for after v1. The data model leaves room for it, but don't build it now.

## Glossary

| Term | Meaning |
|---|---|
| Project | A folder containing `project.hmc.json` and its documents and assets |
| Document | One JSON file of a known kind: screen, component, scene3d, tokens, strings, data, asset meta |
| Screen | A full page of UI. Navigation moves between screens. |
| Component | A reusable node tree with typed **params** and custom **events**. Placed via an `instance` node. |
| Node | An element in a 2D tree (rect, text, image…) or a 3D tree (model, camera, light…) |
| Property (prop) | A typed, named value on a node, e.g. `opacity`, `fill`, `material.Paint.baseColor` |
| Value kind | How a prop value is authored: literal, `$token`, `$t` (translated) or `$bind` (expression) |
| Binding | A prop whose value is an expression (`$bind`), re-evaluated when its inputs change |
| Data source | A named branch of the global `data` tree: static values, simulated signals or recorded sequences |
| State group | A set of mutually exclusive states (e.g. `theme: day/night`). Each state overrides props. |
| Trigger | `event → [condition] → actions` attached to a node |
| Action | A single step a trigger performs: `setState`, `navigate`, `setData`, `playAnimation`… |
| Device profile | Target screen size, density, class and performance budget used for preview and linting |
| Artz | HmiCraft's own engine in C++: logic and drawing, in the editor as WebAssembly and on a target from source. Made for HmiCraft alone |
| Player | The engine instance that runs a prototype: in-editor Play mode, on-device preview, or web export |
| Design mode / Play mode | Editing the static layout vs. running the live prototype |
