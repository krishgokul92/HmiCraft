/**
 * New screens, components and 3D scenes are made at once and named in place (07 § 7.12): no
 * dialog. A free name ("New screen", "New screen 2"…) waits in the Project panel, selected, to be
 * typed over; Enter keeps it, Escape keeps the free name, `folder/Name` moves the file into a
 * subfolder. Rename (menu or double click) edits the name the same way.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '../App';
import { MemoryPlatform } from '../platform/memory';
import { useEditor } from '../state/editor-store';
import { createProject } from '../test-app';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useEditor.getState().session?.dispose();
  useEditor.getState().setSession(null);
});

async function newProject() {
  render(<App platform={new MemoryPlatform()} sampleRoot={null} />);
  await createProject('Naming', 'Center display');
  await screen.findByRole('toolbar', { name: 'Main toolbar' }, { timeout: 15_000 });
  act(() => useEditor.getState().showPanel('project'));
  return useEditor.getState().session!.store;
}

type Store = Awaited<ReturnType<typeof newProject>>;
const named = (store: Store, kind: 'screen' | 'component' | 'scene3d', name: string) =>
  store.listDocs(kind).find((d) => d.data['name'] === name);
const field = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' });

function type(value: string, key: 'Enter' | 'Escape' = 'Enter') {
  fireEvent.change(field(), { target: { value } });
  fireEvent.keyDown(field(), { key });
}

describe('07.12 new items are named in place', () => {
  it('makes a screen at once, opens it and names it from the Project panel', async () => {
    const store = await newProject();
    const prompt = vi.spyOn(window, 'prompt');
    fireEvent.click(screen.getByRole('button', { name: '+ Screen' }));
    const made = named(store, 'screen', 'New screen');
    expect(made?.path).toBe('screens/new-screen.screen.json');
    expect(useEditor.getState().activeDocId).toBe(made?.id);
    expect(field().value).toBe('New screen');
    expect(document.activeElement).toBe(field());

    type('Trip computer');
    expect(store.getDoc(made!.id)?.data['name']).toBe('Trip computer');
    expect(store.getDoc(made!.id)?.path).toBe('screens/trip-computer.screen.json');
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();

    // The next free name; Escape keeps it as it is.
    fireEvent.click(screen.getByRole('button', { name: '+ Screen' }));
    fireEvent.click(screen.getByRole('button', { name: '+ Screen' }));
    type('ignored', 'Escape');
    expect(named(store, 'screen', 'New screen')).toBeDefined();
    expect(named(store, 'screen', 'New screen 2')).toBeDefined();
    expect(prompt).not.toHaveBeenCalled();
  });

  it('puts a component into a subfolder with folder/Name, and renames by double click', async () => {
    const store = await newProject();
    fireEvent.click(screen.getByRole('button', { name: '+ Component' }));
    const made = named(store, 'component', 'New component')!;
    type('gauges/Speed gauge');
    expect(store.getDoc(made.id)?.path).toBe('components/gauges/speed-gauge.component.json');
    expect(store.getDoc(made.id)?.data['name']).toBe('Speed gauge');

    fireEvent.doubleClick(screen.getByTitle('components/gauges/speed-gauge.component.json'));
    expect(field().value).toBe('Speed gauge');
    // A plain name keeps the folder.
    type('Tach gauge');
    expect(store.getDoc(made.id)?.path).toBe('components/gauges/tach-gauge.component.json');
  });

  it('makes a 3D scene and renames it from the menu', async () => {
    const store = await newProject();
    fireEvent.click(screen.getByRole('button', { name: '+ 3D Scene' }));
    const made = named(store, 'scene3d', 'New 3D scene')!;
    // Its section opens while it is named.
    expect(field().value).toBe('New 3D scene');
    type('Vehicle');
    expect(store.getDoc(made.id)?.data['name']).toBe('Vehicle');

    fireEvent.click(screen.getByRole('button', { name: /^▸ 3D Scenes/ }));
    fireEvent.contextMenu(screen.getByTitle(store.getDoc(made.id)!.path));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    type('Car');
    expect(store.getDoc(made.id)?.data['name']).toBe('Car');
  });
});
