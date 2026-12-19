/**
 * What `scripts/codegen.ts` precompiles into `generated/validators.js`.
 *
 * Validators are generated as code at build time (Ajv "standalone") instead of being compiled at
 * runtime: runtime compilation evaluates generated code with `new Function`, which the desktop
 * app's Content Security Policy forbids (09 § 9.7, no eval). It also saves seconds on the first
 * validation.
 */
import { FORMAT_TO_KIND, schemaIdOf } from './schemas';

/** Ajv options for the generated validators (and for tests that compile schemas themselves). */
export const AJV_OPTIONS = {
  allErrors: true,
  verbose: true,
  discriminator: true,
  strictTypes: false,
  strictTuples: false,
} as const;

/**
 * Schema fragments `validateFragment` accepts besides whole documents. Add a ref here and run
 * `pnpm codegen` to validate another fragment.
 */
export const FRAGMENT_REFS: readonly string[] = [
  'urn:hmicraft:schema:common:1#/$defs/Color',
  'urn:hmicraft:schema:common:1#/$defs/Expression',
  'urn:hmicraft:schema:common:1#/$defs/Gradient',
  'urn:hmicraft:schema:common:1#/$defs/PageTransition',
  'urn:hmicraft:schema:common:1#/$defs/Paint',
  'urn:hmicraft:schema:common:1#/$defs/ParamValues',
  'urn:hmicraft:schema:common:1#/$defs/ScreenId',
  'urn:hmicraft:schema:common:1#/$defs/Value',
  'urn:hmicraft:schema:common:1#/$defs/Vec4',
  'urn:hmicraft:schema:logic:1#/$defs/Animations',
  'urn:hmicraft:schema:logic:1#/$defs/StateGroups',
  'urn:hmicraft:schema:logic:1#/$defs/Trigger',
  'urn:hmicraft:schema:logic:1#/$defs/Triggers',
  'urn:hmicraft:schema:node:1#/$defs/Behaviors2d',
  'urn:hmicraft:schema:node:1#/$defs/Node2d',
  'urn:hmicraft:schema:node:1#/$defs/Node3d',
  'urn:hmicraft:schema:project:1#/$defs/DeviceProfile',
];

/** Every ref with a generated validator: each document kind's schema, then `FRAGMENT_REFS`. */
export function precompiledRefs(): string[] {
  const kinds = [...new Set(Object.values(FORMAT_TO_KIND))].sort();
  return [...kinds.map((k) => schemaIdOf(k)), ...FRAGMENT_REFS];
}
