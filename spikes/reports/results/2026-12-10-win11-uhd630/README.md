Raw spike results from 2026-12-10. Machine: Windows 11, Intel Core i5-10300H, Intel UHD Graphics (Comet Lake) via ANGLE/D3D11, Chromium 156 (Claude desktop app browser pane, not on screen, so `requestAnimationFrame` was throttled), Node 24.18.

`s5-webview-run1.json` is the latest run and the only one that includes the `viewportOnly_*` ablations.

`s5-webview-webview2.json` was measured inside the Tauri desktop app (Edge WebView2 158), with the window on screen at 144 Hz. `requestAnimationFrame` was not throttled, so its `raf` numbers are real.
