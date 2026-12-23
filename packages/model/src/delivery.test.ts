import { describe, expect, it } from 'vitest';

import { deliveredData } from './delivery';
import type { JsonObject } from './types';

const doc = (more: JsonObject): JsonObject => ({
  format: 'hmicraft.data',
  formatVersion: 1,
  id: 'ds_v',
  name: 'v',
  fields: { speed: { kind: 'value', type: 'number', value: 0 } },
  ...more,
});

describe('what of a data document leaves the editor', () => {
  it('leaves the address of its feed at home, unless the program connects it', () => {
    const feed = { url: 'ws://user:secret@10.1.2.3:9100', enabled: true, sendWrites: true };
    const data = doc({ feed });
    expect(deliveredData(data, { feed: false })).toEqual(doc({}));
    expect(deliveredData(data, { feed: true })).toEqual(data);
    // Off: nothing connects it, so nothing needs its address.
    expect(deliveredData(doc({ feed: { ...feed, enabled: false } }), { feed: true })).toEqual(
      doc({}),
    );
    // The project keeps it.
    expect(data['feed']).toBe(feed);
  });

  it('leaves the notes of a CAN catalog at home, and keeps what decodes the frames', () => {
    const signal = { name: 'CellMax', start: 0, length: 16, factor: 0.001, unit: 'V' };
    const message = { name: 'BMS', id: 801, cycleMs: 100, timeoutMs: 500 };
    const out = deliveredData(
      doc({
        can: {
          catalog: 'OEM_Powertrain_v7.dbc',
          messages: [
            {
              ...message,
              comment: 'internal: cell limits',
              signals: [{ ...signal, comment: 'not for suppliers' }],
            },
          ],
        },
      }),
      { feed: false },
    );
    expect(out).toEqual(doc({ can: { messages: [{ ...message, signals: [signal] }] } }));
  });

  it('keeps a field that is called like a note', () => {
    const fields = { comment: { kind: 'value', type: 'string', value: '' } };
    expect(deliveredData(doc({ fields }), { feed: false })).toEqual(doc({ fields }));
  });

  it('keeps the order of the keys, so the same project gives the same bytes', () => {
    const data = doc({ feed: { url: 'ws://x' }, can: { messages: [] } });
    expect(Object.keys(deliveredData(data, { feed: false }))).toEqual([
      'format',
      'formatVersion',
      'id',
      'name',
      'fields',
      'can',
    ]);
  });
});
