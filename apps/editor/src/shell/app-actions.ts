/**
 * What the menus and commands of an open project ask of the app around it (07 § 7.2). Each one
 * leaves the open project first, which asks about unsaved changes.
 */
export interface AppActions {
  /** Shows the New project dialog. */
  newProject(): void;
  openFolder(): void;
  openRecent(path: string): void;
  /** Closes the project and shows the start page. */
  showProjects(): void;
  /** Closes the window. Absent in a browser. */
  exit?: (() => void) | undefined;
}

export const NO_APP: AppActions = {
  newProject: () => {},
  openFolder: () => {},
  openRecent: () => {},
  showProjects: () => {},
};
