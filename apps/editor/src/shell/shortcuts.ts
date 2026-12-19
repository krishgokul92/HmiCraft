/** The keyboard shortcuts of 07 § 7.18, for About › Shortcuts. Several keys: any of them. */
const mod = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform) ? '⌘' : 'Ctrl+';

export const SHORTCUTS: readonly {
  title: string;
  keys: readonly (readonly [what: string, keys: string])[];
}[] = [
  {
    title: 'Project',
    keys: [
      ['Save', `${mod}S`],
      ['New window', `${mod}Shift+N`],
      ['Open a document', `${mod}P`],
      ['All commands', `${mod}Shift+P`],
      ['Menu bar', 'F10'],
      ['Settings', `${mod},`],
    ],
  },
  {
    title: 'Play',
    keys: [
      ['Play or stop', 'F5'],
      ['Play from this screen', 'Shift+F5'],
    ],
  },
  {
    title: 'Edit',
    keys: [
      ['Undo', `${mod}Z`],
      ['Redo', `${mod}Shift+Z ${mod}Y`],
      ['Cut, copy, paste', `${mod}X ${mod}C ${mod}V`],
      ['Paste in place', `${mod}Shift+V`],
      ['Duplicate', `${mod}D`],
      ['Delete', 'Delete Backspace'],
      ['Rename', 'F2'],
    ],
  },
  {
    title: 'Arrange',
    keys: [
      ['Group, ungroup', `${mod}G ${mod}Shift+G`],
      ['Create component', `${mod}Alt+K`],
      ['Forward, backward', `${mod}] ${mod}[`],
      ['To front, to back', `${mod}Shift+] ${mod}Shift+[`],
      ['Lock', `${mod}L`],
      ['Hide in the editor', `${mod}Shift+H`],
    ],
  },
  {
    title: 'Canvas',
    keys: [
      ['Select', 'V'],
      ['Rectangle, ellipse, arc', 'R O A'],
      ['Text, image', 'T I'],
      ['Group frame, path', 'F P'],
      ['Zoom in, out', `${mod}= ${mod}-`],
      ['Fit, 100%', `${mod}0 ${mod}1`],
    ],
  },
  {
    title: '3D scene',
    keys: [
      ['Move, rotate, scale', 'W E R'],
      ['Local or world', 'Q'],
      ['Frame the selection', 'F'],
      ['View through the camera', `${mod}Alt+C`],
    ],
  },
];
