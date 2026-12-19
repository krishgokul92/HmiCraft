/** Asset thumbnails for the Assets panel and the asset inspector (07 § 7.11). */
import type { Doc } from '@hmicraft/model';
import { useState } from 'react';

import { assetKind, kindInfo } from './asset-info';

/** An image's picture; a font's "Aa" in its family; a glyph for the other kinds. */
export function Thumbnail({
  doc,
  url,
  version,
}: {
  doc: Doc;
  url: string | null;
  version: number;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const kind = assetKind(doc);
  const key = `${url ?? ''}#${version}`;
  if (kind === 'image' && url && failed !== key)
    return <img src={url} alt="" draggable={false} onError={() => setFailed(key)} />;
  if (kind === 'font') {
    const family = typeof doc.data.family === 'string' ? doc.data.family : '';
    return (
      <span
        className="font-sample"
        style={{
          fontFamily: `"${family}", system-ui, sans-serif`,
          fontStyle: doc.data.style === 'italic' ? 'italic' : 'normal',
        }}
      >
        Aa
      </span>
    );
  }
  return <span className="glyph">{kindInfo(String(doc.data.kind))?.glyph ?? '?'}</span>;
}
