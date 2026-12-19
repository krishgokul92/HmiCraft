/**
 * Per-evaluation state, kept in one module-level object so evaluating allocates nothing.
 * `evaluate` saves and restores it, so a host callback may evaluate another expression.
 */
export const evalState = {
  /** Next `callIndex` for `EvalEnv.random` (06 § 6.5). */
  randomIndex: 0,
  /** Nesting of `evaluate` calls; call sites reuse argument buffers only at depth ≤ 1. */
  depth: 0,
};
