import { describe, expect, it } from 'vitest';

import { basename, dirname, joinPath, normalizePath, relativePath } from './paths';

describe('paths', () => {
  it('normalizes Windows and POSIX paths to forward slashes', () => {
    expect(normalizePath('D:\\HmiCraft\\samples\\')).toBe('D:/HmiCraft/samples');
    expect(normalizePath('/a//b/')).toBe('/a/b');
    expect(normalizePath('C:/')).toBe('C:/');
    expect(normalizePath('/')).toBe('/');
  });

  it('joins, splits and relativizes', () => {
    expect(joinPath('/p', 'screens', 'home.screen.json')).toBe('/p/screens/home.screen.json');
    expect(dirname('/p/screens/home.screen.json')).toBe('/p/screens');
    expect(dirname('C:/x')).toBe('C:/');
    expect(dirname('/x')).toBe('/');
    expect(basename('D:\\p\\project.hmc.json')).toBe('project.hmc.json');
    expect(relativePath('/p', '/p/screens/a.json')).toBe('screens/a.json');
    expect(relativePath('/p', '/p')).toBe('');
    expect(relativePath('/p', '/pq/a.json')).toBeNull();
    expect(relativePath('C:/', 'C:/a/b')).toBe('a/b');
  });
});
