import type { Template } from '../project/templates';
import { DeviceDrawing, templateFor } from './DeviceDrawing';
import { TEMPLATE_PICTURES } from './pictures';

/** The picture of a starter or lesson, or a drawing of its display. */
export function TemplatePicture({ template }: { template: Template }) {
  const src = TEMPLATE_PICTURES[template.id];
  return src !== undefined ? (
    <img src={src} alt="" />
  ) : (
    <DeviceDrawing template={templateFor(template.device.width, template.device.height)} />
  );
}
