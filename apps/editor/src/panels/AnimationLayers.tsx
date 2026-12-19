/**
 * Animation layers in the Timeline panel (07 § 7.8, 03 § 3.5, P1): the layers of the document,
 * the top one first, with their blend mode and weight. A weight can be a binding, so a state or
 * a data value decides how much of a layer shows.
 */
import { useState } from 'react';

import { FieldRow, NumberField, SelectField } from '../ui/fields';
import { kindOf, ValueKindBadge, type ValueKindSources } from '../ui/value-kind';
import { ifConfirmed } from '../ui/confirm';

export interface AnimationLayerData {
  name: string;
  blend: 'override' | 'add';
  /** A number, or a `$bind`. */
  weight: unknown;
}

export interface AnimationLayerPatch {
  blend?: 'override' | 'add';
  weight?: unknown;
}

/** Editing commands of the layer list (implemented by the editor controller). */
export interface AnimationLayerActions {
  /** Creates `layer1`… on top, returns its name. */
  addAnimationLayer(docId: string): string | null;
  setAnimationLayer(
    docId: string,
    name: string,
    patch: AnimationLayerPatch,
    coalesceKey?: string,
  ): void;
  renameAnimationLayer(docId: string, from: string, to: string): void;
  removeAnimationLayer(docId: string, name: string): void;
  /** Moves a layer to a place in the list, 0 = lowest. */
  moveAnimationLayer(docId: string, name: string, index: number): void;
  valueKindSources(): ValueKindSources;
}

/** The animation layers of a host document, bottom to top, with defaults applied. */
export function layersOf(
  data: Readonly<Record<string, unknown>> | undefined,
): AnimationLayerData[] {
  const list = data?.['animationLayers'];
  if (!Array.isArray(list)) return [];
  return list.flatMap((l: unknown): AnimationLayerData[] => {
    if (typeof l !== 'object' || l === null) return [];
    const { name, blend, weight } = l as Record<string, unknown>;
    return typeof name === 'string'
      ? [{ name, blend: blend === 'add' ? 'add' : 'override', weight: weight ?? 1 }]
      : [];
  });
}

function bindingText(v: unknown): string {
  const { $bind, smoothMs } = v as { $bind?: unknown; smoothMs?: unknown };
  return `${String($bind)}${typeof smoothMs === 'number' ? ` ~${smoothMs} ms` : ''}`;
}

export function AnimationLayers({
  docId,
  layers,
  current,
  readOnly,
  actions,
  coalesceKey,
}: {
  docId: string;
  layers: readonly AnimationLayerData[];
  /** Layer of the shown animation, if any. */
  current: string | null;
  readOnly: boolean;
  actions: AnimationLayerActions;
  coalesceKey(field: string, final: boolean): string;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  return (
    <section className="tl-section tl-layers" aria-label="Animation layers">
      <h3 className="tl-heading">
        Layers
        <button
          type="button"
          className="icon-btn"
          aria-label="New layer"
          title="New layer on top"
          disabled={readOnly}
          onClick={() => actions.addAnimationLayer(docId)}
        >
          +
        </button>
      </h3>
      {layers.length === 0 ? (
        <p className="muted">
          Without layers the last started animation wins. Layers let animations blend.
        </p>
      ) : (
        <ul>
          {[...layers].reverse().map((l, i) => {
            const index = layers.length - 1 - i;
            const bound = kindOf(l.weight) !== 'literal';
            return (
              <li key={l.name} className={l.name === current ? 'current' : undefined}>
                <div className="tl-layer-head">
                  {renaming === l.name ? (
                    <input
                      autoFocus
                      aria-label={`Name of layer ${l.name}`}
                      defaultValue={l.name}
                      onFocus={(e) => e.currentTarget.select()}
                      onBlur={(e) => {
                        const to = e.currentTarget.value.trim();
                        setRenaming(null);
                        if (to !== '' && to !== l.name)
                          actions.renameAnimationLayer(docId, l.name, to);
                      }}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') e.currentTarget.blur();
                        else if (e.key === 'Escape') setRenaming(null);
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="link tl-layer-name"
                      title="Rename"
                      disabled={readOnly}
                      onClick={() => setRenaming(l.name)}
                    >
                      {l.name}
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Move ${l.name} up`}
                    title="Move up"
                    disabled={readOnly || index === layers.length - 1}
                    onClick={() => actions.moveAnimationLayer(docId, l.name, index + 1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Move ${l.name} down`}
                    title="Move down"
                    disabled={readOnly || index === 0}
                    onClick={() => actions.moveAnimationLayer(docId, l.name, index - 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Delete ${l.name}`}
                    title="Delete layer"
                    disabled={readOnly}
                    onClick={() =>
                      ifConfirmed(
                        `Delete the layer ${l.name}? Its animations play below all layers then.`,
                        () => actions.removeAnimationLayer(docId, l.name),
                      )
                    }
                  >
                    ✕
                  </button>
                </div>
                <SelectField
                  label="Blend"
                  title="override: replaces what is below; add: adds what its animations change"
                  value={l.blend}
                  options={['override', 'add'] as const}
                  disabled={readOnly}
                  onChange={(blend) => actions.setAnimationLayer(docId, l.name, { blend })}
                />
                <div className="prop-row">
                  <ValueKindBadge
                    value={l.weight}
                    propType="number"
                    displayed={1}
                    sources={actions.valueKindSources()}
                    disabled={readOnly}
                    onSet={(weight) => actions.setAnimationLayer(docId, l.name, { weight })}
                  />
                  {bound ? (
                    <FieldRow label="Weight" title="binding value: click the badge to change it">
                      <span className="non-literal">{bindingText(l.weight)}</span>
                    </FieldRow>
                  ) : (
                    <NumberField
                      label="Weight"
                      title="How much of the layer shows: 0 to 1"
                      value={typeof l.weight === 'number' ? l.weight : 1}
                      min={0}
                      max={1}
                      step={0.01}
                      digits={2}
                      disabled={readOnly}
                      onChange={(weight, final) =>
                        actions.setAnimationLayer(
                          docId,
                          l.name,
                          { weight },
                          coalesceKey(`layer:${l.name}`, final),
                        )
                      }
                    />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
