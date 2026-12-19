/** What a card on the start page says about a project (07 § 7.2), from its `project.hmc.json`. */
import { basename } from '../platform/paths';
import type { RecentProject } from '../platform/types';

export interface ProjectInfo {
  name: string;
  /** The active device profile. */
  device: { name: string; width: number; height: number } | null;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function projectInfo(p: Pick<RecentProject, 'path' | 'project'>): ProjectInfo {
  const fallback: ProjectInfo = { name: basename(p.path), device: null };
  let data: unknown;
  try {
    data = JSON.parse(p.project ?? 'null');
  } catch {
    return fallback;
  }
  if (!isObject(data)) return fallback;
  const profiles = Array.isArray(data['deviceProfiles'])
    ? data['deviceProfiles'].filter(isObject)
    : [];
  const d = profiles.find((x) => x['id'] === data['activeDeviceProfile']) ?? profiles[0];
  const name = data['name'];
  return {
    name: typeof name === 'string' && name.trim() !== '' ? name : fallback.name,
    device:
      d !== undefined && typeof d['width'] === 'number' && typeof d['height'] === 'number'
        ? {
            name: typeof d['name'] === 'string' ? d['name'] : 'Screen',
            width: d['width'],
            height: d['height'],
          }
        : null,
  };
}

/** "Just now", "2 hours ago", "Yesterday", "5 days ago", then the date. */
export function whenOpened(openedAt: number, now = Date.now()): string {
  const minutes = Math.floor((now - openedAt) / 60_000);
  if (openedAt <= 0) return '';
  if (minutes < 2) return 'Just now';
  if (minutes < 60) return `${minutes} minutes ago`;
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(openedAt)) / 86_400_000);
  if (days <= 0) {
    const hours = Math.floor(minutes / 60);
    return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  }
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(openedAt).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}
