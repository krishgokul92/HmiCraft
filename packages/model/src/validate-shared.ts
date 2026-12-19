/** The schema package's validator, shared by validation layers 2 and 4. */
import { createValidator, type Validator } from '@hmicraft/schema';

let sharedValidator: Validator | undefined;

/** The schema validator, compiled once per process on first use. */
export function schemaValidator(): Validator {
  sharedValidator ??= createValidator();
  return sharedValidator;
}
