# S3 · glTF + KTX2 + HDR environment PBR

**Decision: GO on the laptop class. Raspberry Pi 5: not yet measured** (needs the hardware; procedure below). The full asset pipeline works in the browser: glTF 2.0 with `KHR_texture_basisu` textures (ETC1S and UASTC), a Radiance HDR environment prefiltered with PMREM, four PBR materials, and a glTF animation clip.

Code: [`src/s3-pbr.ts`](../src/s3-pbr.ts). Assets come from [`scripts/make-assets.ts`](../scripts/make-assets.ts) (procedural and deterministic, so nothing is downloaded). Raw results: [`results/2026-12-10-win11-uhd630/`](results/2026-12-10-win11-uhd630/README.md).

## Test asset

- `car.glb`, 15.8 MB:
  - 166,564 unique and 226,096 rendered triangles (the wheel mesh is used 4 times);
  - materials `Paint`, `Glass` (alpha blend), `Tire`, `Chrome`;
  - three 1024² KTX2 textures with 11 mip levels: paint albedo (ETC1S), paint normal (UASTC + Zstandard), tire albedo (UASTC);
  - a `DoorsOpen` clip.
- `env.hdr`: 2048×1024 uncompressed RGBE studio environment, 8 MB.

The triangle count is close to the `dev_center` budget of 300,000 ([02 § 2.15](../../Docs/spec/02-data-model.md#215-device-profiles)).

## Results (Intel UHD, Comet Lake; Chromium 156; two runs)

| Step                                          | Time                                        |
| --------------------------------------------- | ------------------------------------------- |
| KTX2 transcode target on this GPU             | **BC7** (format 36492); all 11 mips present |
| Load HDR                                      | 182–323 ms                                  |
| PMREM prefilter                               | 186–236 ms                                  |
| Load GLB (fetch, parse, transcode 3 textures) | 397–465 ms                                  |
| First frame, including shader compilation     | 65–176 ms                                   |

| Render (ACES tone mapping, PMREM env + 1 directional light)      | p50        | p95          |
| ---------------------------------------------------------------- | ---------- | ------------ |
| 1920×1080, MSAA canvas                                           | 9.7 ms     | 12.3–13.4 ms |
| 960×540, MSAA canvas                                             | 4.7–4.8 ms | 5.2–5.4 ms   |
| 960×540 into an MSAA 4× render target (what a `viewport3d` does) | 5.8 ms     | 6.4 ms       |

Everything fits the "open the golden demo ≤ 2 s" and "start Play ≤ 1.5 s" budgets ([09 § 9.6](../../Docs/spec/09-architecture.md#96-non-functional-requirements)), with the 3D load at about 1 s in total. The full-screen 3D frame fits in 16.7 ms on this weaker-than-reference GPU.

## Notes for `renderer-web` and the importer

- The Pi 5 GPU (VideoCore VII) has no BC7 or ASTC, so the transcoder will target **ETC2** there. Check this in the Pi run.
- PMREM costs about 0.2 s per environment. Do it once per environment asset and share the result across viewports and scene instances (05 § 5.12).
- Compile shaders with `renderer.compileAsync()` at screen load, so the first-frame cost doesn't hit a transition.
- An uncompressed HDR is large (8 MB). RLE-compressed `.hdr` files and KTX2 environments (already allowed in 02 § 2.12) are smaller. No change is needed.

## To do: Raspberry Pi 5

1. On the laptop: `pnpm --filter @hmicraft/spikes assets`, then `pnpm --filter @hmicraft/spikes exec vite --host`.
2. On the Pi 5 (Raspberry Pi OS Bookworm, Chromium): check that `chrome://gpu` reports WebGL2 as hardware accelerated. Then open `http://<laptop-ip>:5174/s3-pbr.html` and then `/s5-webview.html`.
3. Results are saved on the laptop in `spikes/results-local/`. Over plain HTTP on the LAN, timers have 0.1 ms resolution, which is fine for frame times.
4. **GO criterion:** the 960×540 viewport at p95 ≤ 33 ms (30 fps, 09 § 9.6). If it misses, try in this order:
   - turn off MSAA on viewport render targets;
   - lower the `embedded` profile's `maxTriangles`;
   - use a smaller PMREM;
   - render the viewport on demand only (05 § 5.12).
