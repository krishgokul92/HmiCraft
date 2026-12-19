/**
 * The Image tool's asset picker (07 § 7.3): the project's images as thumbnails; picking one
 * resolves the tool's request with its id, Cancel and Escape with null.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ProjectSession } from '../project/session';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { ImagePicker, requestImagePick } from './ImagePicker';

const meta = (path: string, data: Record<string, unknown>) => ({
  path: `${path}.meta.json`,
  text: JSON.stringify({ format: 'hmicraft.asset', formatVersion: 1, ...data }),
});

function mount() {
  const { store } = M.modelApi.loadProject([
    meta('assets/images/logo.png', {
      id: 'ast_logo',
      kind: 'image',
      stats: { width: 8, height: 4 },
    }),
    meta('assets/images/bg.jpg', { id: 'ast_bg', kind: 'image' }),
    meta('assets/fonts/Inter.ttf', { id: 'ast_inter', kind: 'font', family: 'Inter' }),
  ]);
  act(() => useEditor.setState({ session: { store } as unknown as ProjectSession }));
  render(<ImagePicker />);
}

afterEach(() => {
  cleanup();
  useEditor.setState({ session: null });
});

describe('07.3 Image tool asset picker', () => {
  it('lists the images and resolves with the picked one', async () => {
    mount();
    expect(screen.queryByRole('dialog')).toBeNull();
    let picked: Promise<string | null> = Promise.resolve(null);
    act(() => {
      picked = requestImagePick();
    });
    const dialog = screen.getByRole('dialog', { name: 'Choose an image' });
    const options = within(dialog).getAllByRole('option');
    expect(options.map((o) => o.getAttribute('aria-label'))).toEqual(['bg.jpg', 'logo.png']);
    fireEvent.click(within(dialog).getByRole('option', { name: 'logo.png' }));
    await expect(picked).resolves.toBe('ast_logo');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Cancel and Escape resolve with null', async () => {
    mount();
    let first: Promise<string | null> = Promise.resolve('x');
    act(() => {
      first = requestImagePick();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await expect(first).resolves.toBeNull();
    let second: Promise<string | null> = Promise.resolve('x');
    act(() => {
      second = requestImagePick();
    });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await expect(second).resolves.toBeNull();
  });
});
