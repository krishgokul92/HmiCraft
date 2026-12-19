/** Spike 2 (browser): yoga-layout with ~2,000 nodes. See `common/yoga-bench.ts`. */
import { log, runSpike } from './common/bench';
import { runYogaSuite } from './common/yoga-bench';

runSpike('s2-yoga', async () => {
  log('Measuring 2 variants × 200 iterations…');
  await new Promise((r) => setTimeout(r, 50));
  const result = runYogaSuite(200, () => performance.now());
  log(`measured text: ${result.measured.verdict.notes.join('; ')}`);
  log(`fixed size:    ${result.fixedSize.verdict.notes.join('; ')}`);
  return { runtime: 'browser', ...result };
});
