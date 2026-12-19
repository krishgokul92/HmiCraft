/** Line drawings of the displays a project can be for (07 § 7.2): template tiles and new cards. */
import type { EmptyTemplateId } from '../project/templates';

/** `lit` is the part in the accent color. */
const DRAWINGS: Record<EmptyTemplateId, { plain: string; lit: string; dashed?: boolean }> = {
  cluster: {
    plain:
      'M8 50c0-17 8-34 26-37C52 10 100 10 118 13c18 3 26 20 26 37 0 6-3 8-8 8H16c-5 0-8-2-8-8zM26 46a19 19 0 1 1 32 0M94 46a19 19 0 1 1 32 0',
    lit: 'M42 35l9-9M110 35l-7-10',
  },
  center: {
    plain:
      'M27 6h98a5 5 0 0 1 5 5v44a5 5 0 0 1-5 5H27a5 5 0 0 1-5-5V11a5 5 0 0 1 5-5zM36 6v54M44 14h42v38H44zM94 14h28v15H94zM94 37h28v15H94z',
    lit: 'M44 44l14-9 10 6 18-13',
  },
  phone: {
    plain:
      'M66 2h20a6 6 0 0 1 6 6v50a6 6 0 0 1-6 6H66a6 6 0 0 1-6-6V8a6 6 0 0 1 6-6zM72 7.500h8M66 47h20M66 54h12',
    lit: 'M67 33a9 9 0 1 1 18 0',
  },
  industrial: {
    plain:
      'M28 6h96a4 4 0 0 1 4 4v46a4 4 0 0 1-4 4H28a4 4 0 0 1-4-4V10a4 4 0 0 1 4-4zM34 13h66v40H34zM110 16h10M110 26h10M110 36h10M110 46h10M42 46V35M52 46V29M62 46V38',
    lit: 'M72 46V21M82 46V30M92 46V25',
  },
  blank: {
    plain: 'M42 6h68a4 4 0 0 1 4 4v46a4 4 0 0 1-4 4H42a4 4 0 0 1-4-4V10a4 4 0 0 1 4-4z',
    lit: 'M76 24v18M67 33h18',
    dashed: true,
  },
};

export function DeviceDrawing({ template }: { template: EmptyTemplateId }) {
  const d = DRAWINGS[template];
  return (
    <svg className="device-drawing" viewBox="0 0 152 66" aria-hidden="true">
      <path d={d.plain} strokeDasharray={d.dashed === true ? '5 5' : undefined} />
      <path d={d.lit} className="lit" />
    </svg>
  );
}

/** The drawing that fits a screen of this size best. */
export function templateFor(width: number, height: number): EmptyTemplateId {
  const ratio = width / Math.max(1, height);
  if (ratio < 1) return 'phone';
  if (ratio > 2.1) return 'cluster';
  return width >= 1280 ? 'center' : 'industrial';
}
