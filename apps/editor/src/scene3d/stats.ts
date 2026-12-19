/**
 * The scene editor's stats bar (07 § 7.14): triangles, draw calls, texture MB and the budget
 * status for the active device profile's limits (02 § 2.15).
 */
import type { DeviceLimits } from '@hmicraft/schema';

import type { RenderStats3D } from './player3d';

export type BudgetLevel = 'ok' | 'near' | 'over' | 'none';

/** Share of a limit from which the status warns. */
export const NEAR_BUDGET = 0.8;

export interface BudgetStatus {
  level: BudgetLevel;
  label: string;
  /** One line per measured limit, e.g. `triangles 120k / 300k (40%)`. */
  details: string[];
}

export function formatCount(n: number): string {
  if (n >= 1e6) return `${trim(n / 1e6)}M`;
  if (n >= 1e3) return `${trim(n / 1e3)}k`;
  return String(Math.round(n));
}

function trim(x: number): string {
  return x >= 100 ? String(Math.round(x)) : String(Math.round(x * 10) / 10);
}

export function formatMB(mb: number): string {
  return mb >= 100 ? `${Math.round(mb)} MB` : `${Math.round(mb * 10) / 10} MB`;
}

export function budgetStatus(
  stats: RenderStats3D | null,
  limits: DeviceLimits | undefined,
): BudgetStatus {
  if (!stats) return { level: 'none', label: 'No render stats', details: [] };
  const checks: { ratio: number; line: string }[] = [];
  if (limits?.maxTriangles && limits.maxTriangles > 0) {
    const ratio = stats.triangles / limits.maxTriangles;
    checks.push({
      ratio,
      line: `triangles ${formatCount(stats.triangles)} / ${formatCount(limits.maxTriangles)} (${Math.round(ratio * 100)}%)`,
    });
  }
  if (limits?.textureMemoryMB && limits.textureMemoryMB > 0) {
    const ratio = stats.textureMB / limits.textureMemoryMB;
    checks.push({
      ratio,
      line: `textures ${formatMB(stats.textureMB)} / ${formatMB(limits.textureMemoryMB)} (${Math.round(ratio * 100)}%)`,
    });
  }
  if (checks.length === 0) return { level: 'none', label: 'No budget', details: [] };
  const worst = Math.max(...checks.map((c) => c.ratio));
  const level: BudgetLevel = worst > 1 ? 'over' : worst >= NEAR_BUDGET ? 'near' : 'ok';
  const label =
    level === 'over' ? 'Over budget' : level === 'near' ? 'Near budget' : 'Within budget';
  return { level, label, details: checks.map((c) => c.line) };
}
