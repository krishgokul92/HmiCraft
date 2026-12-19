/** Spike 2 (Node): the same yoga benchmark as the browser page. Prints JSON. */
import { cpus } from 'node:os';
import { performance } from 'node:perf_hooks';

import { runYogaSuite } from '../src/common/yoga-bench';

const result = runYogaSuite(200, () => performance.now());
console.log(
  JSON.stringify(
    {
      spike: 's2-yoga',
      runtime: `node ${process.version}`,
      cpu: cpus()[0]?.model ?? 'unknown',
      ...result,
    },
    null,
    2,
  ),
);
