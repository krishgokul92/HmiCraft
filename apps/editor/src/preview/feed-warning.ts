/**
 * 08 § 8.5: "In device preview, `127.0.0.1` means the device itself. The editor warns when a
 * feed URL uses loopback while devices are connected." The feed rules (enabled feeds only,
 * loopback hosts) live in the model (`packages/model/src/feeds.ts`); this names the sources.
 */
import { enabledFeeds, isLoopbackUrl, type ProjectStore } from '@hmicraft/model';

export { isLoopbackUrl };

/** `data.<name>` of every enabled feed whose URL is a loopback address. */
export function loopbackFeeds(store: ProjectStore): string[] {
  return enabledFeeds(store)
    .filter((f) => isLoopbackUrl(f.url))
    .map((f) => `data.${f.source}`);
}
