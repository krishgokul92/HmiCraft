# Golden-image fixtures

Rendering fixtures for the golden-image suite ([09 § 9.5](../../Docs/spec/09-architecture.md#95-testing-strategy)):
each folder is a mini project, a `fixture.json` and the reference `expected.png`. `_shared/` holds
3D test models used by several fixtures. These folders are not conformance fixtures; the
conformance runner skips `golden/`.

`reference-browser.json` records the browser build and OS the references were made with
(written by `pnpm golden:update`); with another browser the comparisons are skipped, or fail with
`--strict` ([Reference browser](../../tools/golden/README.md#reference-browser)).

Run, format and coverage: [`tools/golden/README.md`](../../tools/golden/README.md).

```sh
corepack pnpm golden
```
