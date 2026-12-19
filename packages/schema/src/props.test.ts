import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import {
  ALL_SCHEMAS,
  NODE_TYPES,
  NODE_TYPES_2D,
  PROPS_FILE_SCHEMA,
  getBehaviorDefaults,
  getBehaviorsFor,
  getCanonicalPropOrder,
  getInterpolation,
  getNodeProps,
  getObjectDefaults,
  getPropDef,
  getPropDefault,
  props,
} from './index';
import { literalSchema } from './prop-schemas';
import { PACKAGE_ROOT, readJson } from './test-utils';

function makeAjv(): Ajv2020 {
  const ajv = new Ajv2020({
    allErrors: true,
    discriminator: true,
    strictTypes: false,
    strictTuples: false,
  });
  for (const schema of ALL_SCHEMAS) ajv.addSchema(schema as Record<string, unknown>);
  return ajv;
}

describe('props.json', () => {
  it('04.7 props.json validates against its own schema', () => {
    const ajv = makeAjv();
    const validate = ajv.getSchema(String(PROPS_FILE_SCHEMA['$id']));
    expect(validate).toBeDefined();
    const ok = validate?.(readJson(`${PACKAGE_ROOT}/props.json`));
    expect(validate?.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it('02.6 every 2D node type has a resolved width and height default', () => {
    for (const type of NODE_TYPES_2D) {
      expect(getPropDefault(type, 'width'), `${type}.width`).not.toBeNull();
      expect(getPropDefault(type, 'height'), `${type}.height`).not.toBeNull();
    }
  });

  it('04.7 every resolved default is a valid literal of its prop (null only where nullable)', () => {
    const ajv = makeAjv();
    for (const type of NODE_TYPES) {
      for (const def of getNodeProps(type)) {
        if (def.required === true) continue;
        const ok = ajv.validate(literalSchema(def), def.default);
        expect(ok, `${type}.${def.name} default ${JSON.stringify(def.default)}`).toBe(true);
      }
    }
    for (const [name, behavior] of Object.entries(props.behaviors)) {
      for (const [field, def] of Object.entries(behavior.fields)) {
        expect(ajv.validate(literalSchema(def), def.default), `${name}.${field}`).toBe(true);
      }
    }
  });

  it('02.6 type-specific defaults from the spec', () => {
    expect(getPropDefault('rect', 'width')).toBe(100);
    expect(getPropDefault('arc', 'width')).toBe(200);
    expect(getPropDefault('group', 'width')).toBe('hug');
    expect(getPropDefault('navigator', 'height')).toBe('fill');
    expect(getPropDefault('navigator', 'clip')).toBe(true);
    expect(getPropDefault('group', 'clip')).toBe(false);
    expect(getPropDefault('repeater', 'layout')).toBe('stack');
    expect(getPropDefault('group', 'layout')).toBe('absolute');
    expect(getPropDefault('viewport3d', 'width')).toBe(640);
    expect(getPropDefault('viewport3d', 'camera')).toBe('');
    expect(getPropDefault('text', 'fontFamily')).toBeNull();
    expect(getPropDefault('rect', 'fill')).toBe('#D9D9D9FF');
    expect(getPropDefault('light', 'color')).toBe('#FFFFFFFF');
    expect(getPropDefault('rect', 'value')).toBeNull();
    expect(getPropDefault('rect', 'scrollY')).toBe(0);
    expect(getPropDefault('rect', 'nope')).toBeUndefined();
  });

  it('04.4 canonical prop order: common props, then the type props, then behavior props', () => {
    const order = getCanonicalPropOrder('rect');
    expect(order.slice(0, 4)).toEqual(['x', 'y', 'width', 'height']);
    const firstOwn = order.indexOf('fill');
    expect(order.slice(firstOwn, firstOwn + 6)).toEqual([
      'fill',
      'stroke',
      'strokeWidth',
      'strokeAlign',
      'cornerRadius',
      'shadow',
    ]);
    expect(order.indexOf('isolate')).toBeLessThan(firstOwn);
    expect(order.slice(-3)).toEqual(['value', 'scrollX', 'scrollY']);
    expect(getCanonicalPropOrder('scene')).not.toContain('position');
    expect(getCanonicalPropOrder('model').slice(0, 4)).toEqual([
      'position',
      'rotation',
      'scale',
      'visible',
    ]);
  });

  it('02.14.2 keyed material and part overrides resolve on model only', () => {
    expect(getPropDef('model', 'material.Paint.baseColor')?.type).toBe('color');
    expect(getPropDef('model', 'material.Car.Paint.roughness')?.type).toBe('number');
    expect(getPropDef('model', 'part.DoorFL.visible')?.type).toBe('boolean');
    expect(getPropDef('model', 'part.DoorFL.position')?.priority).toBe('P1');
    expect(getPropDef('model', 'material.Paint.unknown')).toBeUndefined();
    expect(getPropDef('camera', 'material.Paint.baseColor')).toBeUndefined();
  });

  it('02.2 interpolation follows the property type', () => {
    expect(getInterpolation('rect', 'x')).toBe('linear');
    expect(getInterpolation('text', 'fontWeight')).toBe('linearRound');
    expect(getInterpolation('rect', 'fill')).toBe('paint');
    expect(getInterpolation('rect', 'visible')).toBe('switch');
    expect(getInterpolation('light', 'color')).toBe('oklab');
    expect(getInterpolation('rect', 'width')).toBe('size');
    expect(getInterpolation('rect', 'nope')).toBeUndefined();
  });

  it('02.8 behavior defaults and placement', () => {
    expect(getBehaviorDefaults('pressable')).toEqual({ longPressMs: 500, swipe: false });
    expect(getBehaviorDefaults('draggable')).toEqual({
      mode: 'value',
      axis: 'x',
      min: 0,
      max: 1,
      step: 0,
      bounds: 'parent',
    });
    expect(getBehaviorDefaults('scrollable')).toMatchObject({
      axis: 'y',
      inertia: true,
      overscroll: 'bounce',
      snap: null,
    });
    expect(getBehaviorsFor('rect')).toEqual(['pressable', 'draggable', 'scrollable', 'focusable']);
    expect(getBehaviorsFor('camera')).toEqual(['orbit']);
    expect(getBehaviorsFor('model')).toEqual(['pickable']);
    expect(getBehaviorsFor('light')).toEqual([]);
  });

  it('03 object defaults: state and page transitions, overlays, animations', () => {
    expect(getObjectDefaults('stateTransition')).toEqual({
      durationMs: 0,
      easing: 'easeInOutCubic',
      delayMs: 0,
    });
    expect(getObjectDefaults('pageTransition')).toEqual({
      kind: 'fade',
      durationMs: 250,
      easing: 'easeInOutCubic',
    });
    expect(getObjectDefaults('openOverlay')).toMatchObject({
      modal: true,
      dismissOnBackdrop: true,
      position: 'center',
    });
    expect(getObjectDefaults('animation')).toEqual({
      loop: 'none',
      repeat: 0,
      autoplay: false,
      fill: 'commit',
    });
    expect(getObjectDefaults('nope')).toBeUndefined();
  });
});
