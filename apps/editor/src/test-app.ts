/** Steps through the start page and the menus that several tests of the whole app share. */
import { act, fireEvent, screen } from '@testing-library/react';

const button = (name: string) => screen.getByRole('button', { name });

/** Start page › Samples › Open sample. */
export function openSample(): void {
  fireEvent.click(button('Samples'));
  fireEvent.click(button('Open sample'));
}

/** Start page › a template › Create project. */
export async function createProject(name: string, template: string): Promise<void> {
  fireEvent.click(button('New project'));
  fireEvent.change(screen.getByRole('textbox', { name: 'Project name' }), {
    target: { value: name },
  });
  fireEvent.click(screen.getByRole('radio', { name: new RegExp(`^${template}`) }));
  await act(async () => fireEvent.click(button('Create project')));
}

/** Runs an entry of the editor's menu bar, e.g. `menu('File', 'Close project')`. */
export async function menu(title: string, entry: string | RegExp): Promise<void> {
  const bar = screen.getByRole('menubar');
  const open = [...bar.querySelectorAll('button')].find((b) => b.textContent === title)!;
  fireEvent.click(open);
  await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: entry })));
}
