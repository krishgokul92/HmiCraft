/** Why a model cannot be prepared, in words for the person who uses the deploy tool. */
export class ModelError extends Error {}

/** The largest section: every offset in it fits into 32 bits with room to spare. */
export const MAX_SECTION_BYTES = 2 ** 30;
