/**
 * Entry of the in-editor Play page (`play.html`): waits for the editor's MessagePort, then runs
 * the player in the page body. See `connect.ts` for the handshake with the parent window.
 */
import { messagePortPort } from '@hmicraft/protocol';

import { connectFromParent } from './connect';
import { showMessagePage, startPlayer } from './dom-shell';
import { ignoreDrops } from './drop-guard';

ignoreDrops(window);
if (window.parent === window) {
  document.body.style.margin = '0';
  showMessagePage(
    document.body,
    'HmiCraft Play',
    'This page runs inside the HmiCraft editor (Play) or the player dev harness (harness.html).',
  );
} else {
  connectFromParent(window, (port) => {
    startPlayer({ port: messagePortPort(port), root: document.body });
  });
}
