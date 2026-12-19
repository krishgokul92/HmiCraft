# Third-party notices

HmiCraft ships the third-party content and software listed here (09 § 9.8). This file is
generated from the production dependency tree by `scripts/third-party-notices.mjs`
(`pnpm notices`; `pnpm notices:check` fails when it is out of date). The license of each item
applies to that item; the copyright lines are quoted from its license files.

## Bundled content

| Item | Where | License |
| --- | --- | --- |
| Inter 4.1 (variable, upright), © The Inter Project Authors | `packages/std-library/assets/fonts/InterVariable.woff2`; copied into new projects and the Drive Demo | OFL-1.1, see `packages/std-library/assets/fonts/Inter-OFL.txt` |
| FreeType 2.14.3, portions © The FreeType Project (www.freetype.org); all rights reserved | Editor and player pages: `artz_editor.wasm`, the drawing of the engine (letter shapes) | FreeType License (FTL), see `native/third_party/licenses/freetype.txt` |
| HarfBuzz 15.2.0, © the HarfBuzz authors | Editor and player pages: `artz_editor.wasm`, the drawing of the engine (letter positions) | MIT-Modern-Variant, see `native/third_party/licenses/harfbuzz.txt` |
| Brotli 1.1.0 decoder, © The Brotli Authors | Editor and player pages: `artz_editor.wasm` (unpacks WOFF2 fonts) | MIT, see `native/third_party/licenses/brotli.txt` |
| Yoga 3.2.1 (C++), © Facebook, Inc. and its affiliates | Editor and player pages: `artz_logic.wasm`, the logic of the engine (stack and grid layout); the Windows player | MIT, see `native/third_party/licenses/yoga.txt` |
| stb_image (Sean Barrett), parts of fdlibm (© Sun Microsystems), environment light filtering and shader code of three.js | Editor and player pages: the engine (`artz_editor.wasm`, `artz_logic.wasm`) and its picture and light preparation (`packages/deploy`, WebAssembly) | MIT or public domain, the fdlibm permission notice, MIT; see `native/third_party/licenses` |
| Drive Demo car model and studio environment | `samples/drive-demo/assets/models/car.glb`, `samples/drive-demo/assets/environments/studio.hdr` | Original: generated procedurally by `samples/tools/make-demo-assets.ts`; no third-party content |
| 3D library: cars, road users, road, studio light and recorded drive | `packages/std-library/assets/models`; copied into a project that uses them | Original: generated procedurally by `tools/models`; no third-party content |

## npm packages in the editor and player (27)

Licenses: MIT (20), Apache-2.0 (2), MIT OR Apache-2.0 (2), Apache-2.0 OR MIT (1), BSD-3-Clause (1), Unlicense (1).

| Package | Version | License | Copyright | Source |
| --- | --- | --- | --- | --- |
| @anthropic-ai/sdk | 1.20.0 | Apache-2.0 | Copyright 2023 Anthropic, PBC. | https://github.com/anthropics/anthropic-sdk-typescript#readme |
| @babel/runtime | 7.29.17 | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors | https://babel.dev/docs/en/next/babel-runtime |
| @opentelemetry/api | 1.10.0 | Apache-2.0 |  | https://github.com/open-telemetry/opentelemetry-js/tree/main/api |
| @stablelib/base64 | 1.0.1 | MIT | Copyright (C) 2016 Dmitry Chestnykh | https://github.com/StableLib/stablelib/tree/master/packages/base64 |
| @tauri-apps/api | 2.13.0 | Apache-2.0 OR MIT | Copyright (c) 2017 - Present Tauri Apps Contributors | https://github.com/tauri-apps/tauri#readme |
| @tauri-apps/plugin-dialog | 2.9.0 | MIT OR Apache-2.0 |  | https://github.com/tauri-apps/plugins-workspace#readme |
| @tauri-apps/plugin-opener | 2.7.3 | MIT OR Apache-2.0 |  | https://github.com/tauri-apps/plugins-workspace#readme |
| ajv | 8.20.0 | MIT | Copyright (c) 2015-2021 Evgeny Poberezkin | https://ajv.js.org |
| ajv-formats | 3.0.1 | MIT | Copyright (c) 2020 Evgeny Poberezkin | https://github.com/ajv-validator/ajv-formats#readme |
| dockview | 8.11.1 | MIT | Copyright (c) 2021 mathuo | https://github.com/dockview/dockview |
| dockview-core | 8.11.1 | MIT | Copyright (c) 2021 mathuo | https://github.com/dockview/dockview |
| dockview-react | 8.11.1 | MIT | Copyright (c) 2021 mathuo | https://github.com/dockview/dockview |
| fast-deep-equal | 3.1.3 | MIT | Copyright (c) 2017 Evgeny Poberezkin | https://github.com/epoberezkin/fast-deep-equal#readme |
| fast-sha256 | 1.3.0 | Unlicense |  | https://github.com/dchest/fast-sha256-js#readme |
| fast-uri | 3.1.9 | BSD-3-Clause | Copyright (c) 2011-2021, Gary Court until https://github.com/garycourt/uri-js/commit/a1acf730b4bba3f1097c9f52e7d9d3aba8cdcaae; Copyright (c) 2021-present The Fastify team <https://github.com/fastify/fastify#team> | https://github.com/fastify/fast-uri |
| immer | 11.2.14 | MIT | Copyright (c) 2017 Michel Weststrate | https://github.com/immerjs/immer#readme |
| json-schema-to-ts | 3.1.1 | MIT | Copyright (c) 2020 Thomas Aribart | https://github.com/ThomasAribart/json-schema-to-ts#readme |
| json-schema-traverse | 1.0.0 | MIT | Copyright (c) 2017 Evgeny Poberezkin | https://github.com/epoberezkin/json-schema-traverse#readme |
| react | 19.3.1 | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. | https://react.dev/ |
| react-dom | 19.3.1 | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. | https://react.dev/ |
| require-from-string | 2.0.2 | MIT | Copyright (c) Vsevolod Strukchinsky <floatdrop@gmail.com> (github.com/floatdrop) | https://github.com/floatdrop/require-from-string#readme |
| scheduler | 0.28.0 | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. | https://react.dev/ |
| standardwebhooks | 1.3.0 | MIT |  | https://github.com/standard-webhooks/standard-webhooks/tree/main/libraries/javascript |
| three | 0.187.0 | MIT | Copyright © 2010-2026 three.js authors | https://threejs.org/ |
| ts-algebra | 2.0.0 | MIT | Copyright (c) 2020 Thomas Aribart | https://github.com/ThomasAribart/ts-algebra#readme |
| zod | 4.6.7 | MIT | Copyright (c) 2025 Colin McDonnell | https://zod.dev |
| zustand | 5.1.0 | MIT | Copyright (c) 2019 Paul Henschel | https://github.com/pmndrs/zustand |

## Rust crates in the desktop app (500)

Licenses: MIT OR Apache-2.0 (224), MIT (117), Apache-2.0 OR MIT (49), Zlib OR Apache-2.0 OR MIT (19), Unicode-3.0 (18), MIT/Apache-2.0 (14), Unlicense OR MIT (14), Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT (5), MPL-2.0 (5), Apache-2.0 (3), Apache-2.0/MIT (3), ISC (3), BSD-2-Clause OR Apache-2.0 OR MIT (2), BSD-3-Clause (2), BSD-3-Clause OR MIT OR Apache-2.0 (2), MIT OR Apache-2.0 OR LGPL-2.1-or-later (2), MIT OR Zlib OR Apache-2.0 (2), Unlicense/MIT (2), Zlib (2), (MIT OR Apache-2.0) AND Unicode-3.0 (1), 0BSD OR MIT OR Apache-2.0 (1), Apache-2.0 / MIT (1), Apache-2.0 AND MIT (1), Apache-2.0 OR BSL-1.0 (1), BSD-3-Clause AND MIT (1), BSD-3-Clause/MIT (1), CC0-1.0 (1), CC0-1.0 OR MIT-0 OR Apache-2.0 (1), MIT AND BSD-3-Clause (1), MIT OR Apache-2.0 OR Zlib (1), MIT OR BSD-3-Clause (1).

| Crate | Version | License | Copyright | Source |
| --- | --- | --- | --- | --- |
| adler2 | 2.0.1 | 0BSD OR MIT OR Apache-2.0 | Copyright (C) Jonas Schievink <jonasschievink@gmail.com> | https://github.com/oyvindln/adler2 |
| aes | 0.9.4 | MIT OR Apache-2.0 | Copyright (c) 2018-2024 The RustCrypto Project Developers; Copyright (c) 2018 Artyom Pavlov | https://github.com/RustCrypto/block-ciphers |
| aho-corasick | 1.1.5 | Unlicense OR MIT | Copyright (c) 2015 Andrew Gallant | https://github.com/BurntSushi/aho-corasick |
| alloc-no-stdlib | 3.0.0 | BSD-3-Clause | Copyright (c) 2016 Dropbox, Inc. | https://github.com/dropbox/rust-alloc-no-stdlib |
| alloc-stdlib | 0.3.0 | BSD-3-Clause |  | https://github.com/dropbox/rust-alloc-no-stdlib |
| android_system_properties | 0.1.7 | MIT OR Apache-2.0 | Copyright 2016 Nicolas Silva; Copyright (c) 2013 Nicolas Silva | https://github.com/nical/android_system_properties |
| anyhow | 1.0.105 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/anyhow |
| apple-native-keyring-store | 1.0.3 | MIT OR Apache-2.0 | Copyright [2017] [keyring developers]; Copyright (c) 2016 keyring Developers | https://github.com/open-source-cooperative/apple-native-keyring-store.git |
| async-broadcast | 0.7.2 | MIT OR Apache-2.0 | Copyright 2020 Yoshua Wuyts; Copyright (c) 2020 Yoshua Wuyts | https://github.com/smol-rs/async-broadcast |
| async-channel | 2.5.0 | Apache-2.0 OR MIT |  | https://github.com/smol-rs/async-channel |
| async-executor | 1.14.1 | Apache-2.0 OR MIT |  | https://github.com/smol-rs/async-executor |
| async-io | 2.6.0 | Apache-2.0 OR MIT |  | https://github.com/smol-rs/async-io |
| async-lock | 3.5.0 | Apache-2.0 OR MIT |  | https://github.com/smol-rs/async-lock |
| async-process | 2.6.0 | Apache-2.0 OR MIT |  | https://github.com/smol-rs/async-process |
| async-recursion | 1.2.0 | MIT OR Apache-2.0 |  | https://github.com/dcchut/async-recursion |
| async-signal | 0.2.15 | Apache-2.0 OR MIT |  | https://github.com/smol-rs/async-signal |
| async-task | 4.8.0 | Apache-2.0 OR MIT |  | https://github.com/smol-rs/async-task |
| async-trait | 0.1.92 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/async-trait |
| atk | 0.19.0 | MIT |  | https://github.com/gtk-rs/gtk3-rs |
| atk-sys | 0.19.0 | MIT |  | https://github.com/gtk-rs/gtk3-rs |
| atomic-waker | 1.1.2 | Apache-2.0 OR MIT | Copyright (c) 2016 Alex Crichton; Copyright (c) 2017 The Tokio Authors | https://github.com/smol-rs/atomic-waker |
| axum | 0.8.9 | MIT | Copyright (c) 2019 axum Contributors | https://github.com/tokio-rs/axum |
| axum-core | 0.5.6 | MIT | Copyright (c) 2019–2025 axum Contributors | https://github.com/tokio-rs/axum |
| base64 | 0.21.7 | MIT OR Apache-2.0 | Copyright (c) 2015 Alice Maz | https://github.com/marshallpierce/rust-base64 |
| base64 | 0.22.1 | MIT OR Apache-2.0 | Copyright (c) 2015 Alice Maz | https://github.com/marshallpierce/rust-base64 |
| base64 | 0.23.1 | MIT OR Apache-2.0 | Copyright (c) 2025 Alice Maz, Marshall Pierce | https://github.com/marshallpierce/rust-base64 |
| bit-set | 0.11.1 | Apache-2.0 OR MIT | Copyright (c) 2023 The Rust Project Developers | https://github.com/contain-rs/bit-vec |
| bit-vec | 0.10.2 | Apache-2.0 OR MIT | Copyright (c) 2023 The Rust Project Developers | https://github.com/contain-rs/bit-vec |
| bitflags | 2.13.2 | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | https://github.com/bitflags/bitflags |
| block-buffer | 0.10.4 | MIT OR Apache-2.0 | Copyright (c) 2018-2019 The RustCrypto Project Developers | https://github.com/RustCrypto/utils |
| block-buffer | 0.12.2 | MIT OR Apache-2.0 | Copyright (c) 2018-2025 The RustCrypto Project Developers | https://github.com/RustCrypto/utils |
| block-padding | 0.4.2 | MIT OR Apache-2.0 | Copyright (c) 2018-2025 The RustCrypto Project Developers | https://github.com/RustCrypto/utils |
| block2 | 0.6.2 | MIT |  | https://github.com/madsmtm/objc2 |
| blocking | 1.7.0 | Apache-2.0 OR MIT |  | https://github.com/smol-rs/blocking |
| brotli | 9.1.5 | BSD-3-Clause AND MIT | Copyright (c) 2016 Dropbox, Inc.; Copyright (c) 2009, 2010, 2013-2016 by the Brotli Authors. | https://github.com/dropbox/rust-brotli |
| brotli-decompressor | 6.4.2 | BSD-3-Clause/MIT | Copyright (c) 2016 Dropbox, Inc. | https://github.com/dropbox/rust-brotli-decompressor |
| bs58 | 0.5.1 | MIT/Apache-2.0 | Copyright (c) 2016 The roaring-rs developers. | https://github.com/Nullus157/bs58-rs |
| bumpalo | 3.20.4 | MIT OR Apache-2.0 | Copyright (c) 2019 Nick Fitzgerald | https://github.com/fitzgen/bumpalo |
| bytemuck | 1.25.2 | Zlib OR Apache-2.0 OR MIT | Copyright (c) 2019 Daniel "Lokathor" Gee. | https://github.com/Lokathor/bytemuck |
| byteorder | 1.5.1 | Unlicense OR MIT | Copyright (c) 2015 Andrew Gallant | https://github.com/BurntSushi/byteorder |
| bytes | 1.12.2 | MIT | Copyright (c) 2018 Carl Lerche | https://github.com/tokio-rs/bytes |
| cairo-rs | 0.22.11 | MIT |  | https://github.com/gtk-rs/gtk-rs-core |
| cairo-sys-rs | 0.22.9 | MIT |  | https://github.com/gtk-rs/gtk-rs-core |
| camino | 1.2.6 | MIT OR Apache-2.0 |  | https://github.com/camino-rs/camino |
| cargo-platform | 0.3.3 | MIT OR Apache-2.0 |  | https://github.com/rust-lang/cargo |
| cargo_metadata | 0.23.1 | MIT |  | https://github.com/oli-obk/cargo_metadata |
| cbc | 0.2.1 | MIT OR Apache-2.0 | Copyright (c) 2018-2022 RustCrypto Developers; Copyright (c) 2018 Artyom Pavlov | https://github.com/RustCrypto/block-modes |
| cesu8 | 1.1.0 | Apache-2.0/MIT |  | https://github.com/emk/cesu8-rs |
| cfb | 0.14.0 | MIT | Copyright (c) 2017 Matthew D. Steele | https://github.com/mdsteele/rust-cfb |
| cfg-if | 1.0.5 | MIT OR Apache-2.0 | Copyright (c) 2014 Alex Crichton | https://github.com/rust-lang/cfg-if |
| chrono | 0.4.45 | MIT OR Apache-2.0 | Copyright (c) 2014, Kang Seonghoon. | https://github.com/chronotope/chrono |
| cipher | 0.5.2 | MIT OR Apache-2.0 | Copyright (c) 2016-2025 RustCrypto Developers | https://github.com/RustCrypto/traits |
| cmov | 0.5.4 | Apache-2.0 OR MIT | Copyright (c) 2022-2026 The RustCrypto Project Developers | https://github.com/RustCrypto/utils |
| combine | 4.6.10 | MIT | Copyright (c) 2015 Markus Westerlind | https://github.com/Marwes/combine |
| concurrent-queue | 2.5.0 | Apache-2.0 OR MIT |  | https://github.com/smol-rs/concurrent-queue |
| const-oid | 0.10.3 | Apache-2.0 OR MIT | Copyright (c) 2020-2026 The RustCrypto Project Developers | https://github.com/RustCrypto/formats |
| cookie | 0.18.3 | MIT OR Apache-2.0 | Copyright 2017 Sergio Benitez; Copyright 2014 Alex Chricton; Copyright (c) 2017 Sergio Benitez | https://github.com/SergioBenitez/cookie-rs |
| core-foundation | 0.10.1 | MIT OR Apache-2.0 | Copyright (c) 2012-2013 Mozilla Foundation | https://github.com/servo/core-foundation-rs |
| core-foundation-sys | 0.8.7 | MIT OR Apache-2.0 | Copyright (c) 2012-2013 Mozilla Foundation | https://github.com/servo/core-foundation-rs |
| core-graphics | 0.25.0 | MIT OR Apache-2.0 | Copyright (c) 2012-2013 Mozilla Foundation | https://github.com/servo/core-foundation-rs |
| core-graphics-types | 0.2.0 | MIT OR Apache-2.0 | Copyright (c) 2012-2013 Mozilla Foundation | https://github.com/servo/core-foundation-rs |
| cpubits | 0.1.1 | MIT OR Apache-2.0 | Copyright (c) 2023-2026 The RustCrypto Project Developers | https://github.com/RustCrypto/utils |
| cpufeatures | 0.2.17 | MIT OR Apache-2.0 | Copyright (c) 2020-2025 The RustCrypto Project Developers | https://github.com/RustCrypto/utils |
| cpufeatures | 0.3.2 | MIT OR Apache-2.0 | Copyright (c) 2020-2026 The RustCrypto Project Developers | https://github.com/RustCrypto/utils |
| crc32fast | 1.5.6 | MIT OR Apache-2.0 | Copyright (c) 2018 Sam Rijs, Alex Crichton and contributors | https://github.com/srijs/rust-crc32fast |
| crossbeam-channel | 0.5.17 | MIT OR Apache-2.0 | Copyright (c) 2019 The Crossbeam Project Developers; COPYRIGHT AND/OR OTHER APPLICABLE LAW. ANY USE OF THE WORK OTHER THAN AS; copyright protection under copyright law or other applicable laws. | https://github.com/crossbeam-rs/crossbeam |
| crossbeam-utils | 0.8.23 | MIT OR Apache-2.0 | Copyright (c) 2019 The Crossbeam Project Developers | https://github.com/crossbeam-rs/crossbeam |
| crypto-common | 0.1.7 | MIT OR Apache-2.0 | Copyright (c) 2021 RustCrypto Developers | https://github.com/RustCrypto/traits |
| crypto-common | 0.2.2 | MIT OR Apache-2.0 | Copyright (c) 2021-2026 RustCrypto Developers | https://github.com/RustCrypto/traits |
| cssparser | 0.38.0 | MPL-2.0 |  | https://github.com/servo/rust-cssparser |
| cssparser-macros | 0.7.1 | MPL-2.0 |  | https://github.com/servo/rust-cssparser |
| ctor | 1.0.14 | Apache-2.0 OR MIT |  | https://github.com/mmastrac/linktime |
| ctutils | 0.4.9 | Apache-2.0 OR MIT | Copyright (c) 2025-2026 The RustCrypto Project Developers | https://github.com/RustCrypto/utils |
| darling | 0.24.1 | MIT | Copyright (c) 2017 Ted Driggs | https://github.com/TedDriggs/darling |
| darling_core | 0.24.1 | MIT | Copyright (c) 2017 Ted Driggs | https://github.com/TedDriggs/darling |
| darling_macro | 0.24.1 | MIT | Copyright (c) 2017 Ted Driggs | https://github.com/TedDriggs/darling |
| data-encoding | 2.11.1 | MIT | Copyright (c) 2015-2020 Julien Cretin; Copyright (c) 2017-2020 Google Inc. | https://github.com/ia0/data-encoding |
| dbus | 0.9.12 | Apache-2.0/MIT | Copyright 2014-2018 David Henningsson <diwic@ubuntu.com> and other contributors; Copyright (c) 2014-2018 David Henningsson <diwic@ubuntu.com> and other contributors | https://github.com/diwic/dbus-rs |
| deranged | 0.5.9 | MIT OR Apache-2.0 | Copyright 2024 Jacob Pratt et al.; Copyright (c) 2024 Jacob Pratt et al. | https://github.com/jhpratt/deranged |
| derive_more | 2.1.1 | MIT | Copyright (c) 2016 Jelte Fennema | https://github.com/JelteF/derive_more |
| derive_more-impl | 2.1.1 | MIT | Copyright (c) 2016 Jelte Fennema | https://github.com/JelteF/derive_more |
| digest | 0.10.7 | MIT OR Apache-2.0 | Copyright (c) 2017 Artyom Pavlov | https://github.com/RustCrypto/traits |
| digest | 0.11.3 | MIT OR Apache-2.0 | Copyright (c) 2017-2025 RustCrypto Developers; Copyright (c) 2017 Artyom Pavlov | https://github.com/RustCrypto/traits |
| dirs | 7.0.0 | MIT OR Apache-2.0 | Copyright (c) 2018-2019 dirs-rs contributors | https://codeberg.org/dirs/dirs-rs |
| dirs-sys | 0.5.0 | MIT OR Apache-2.0 | Copyright (c) 2018-2019 dirs-rs contributors | https://github.com/dirs-dev/dirs-sys-rs |
| dispatch2 | 0.3.1 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| displaydoc | 0.2.7 | MIT OR Apache-2.0 |  | https://github.com/yaahc/displaydoc |
| dlopen2 | 0.8.2 | MIT |  | https://github.com/OpenByteDev/dlopen2 |
| dlopen2_derive | 0.4.3 | MIT |  | https://github.com/OpenByteDev/dlopen2 |
| dom_query | 0.30.0 | MIT | Copyright (c) 2023 Mykola Humanov | https://github.com/niklak/dom_query |
| dpi | 0.1.2 | Apache-2.0 AND MIT | Copyright (c) 2018 Jorge Aparicio; copyright:; Copyright © 2005-2020 Rich Felker, et al. | https://github.com/rust-windowing/winit |
| dtoa | 1.0.11 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/dtoa |
| dtoa-short | 0.3.5 | MPL-2.0 |  | https://github.com/upsuper/dtoa-short |
| dunce | 1.0.5 | CC0-1.0 OR MIT-0 OR Apache-2.0 |  | https://gitlab.com/kornelski/dunce |
| dyn-clone | 1.0.20 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/dyn-clone |
| embed_plist | 1.2.2 | MIT OR Apache-2.0 | Copyright (c) 2020 Nikolai Vazquez | https://github.com/nvzqz/embed-plist-rs |
| endi | 1.1.1 | MIT |  | https://github.com/zeenix/endi |
| enumflags2 | 0.7.12 | MIT OR Apache-2.0 | Copyright 2017-2023 Maik Klein, Maja Kądziołka; Copyright (c) 2017-2023 Maik Klein, Maja Kądziołka | https://github.com/meithecatte/enumflags2 |
| enumflags2_derive | 0.7.12 | MIT OR Apache-2.0 | Copyright [2017] [Maik Klein]; Copyright (c) 2017 Maik Klein | https://github.com/meithecatte/enumflags2 |
| equivalent | 1.0.3 | Apache-2.0 OR MIT | Copyright (c) 2016--2023 | https://github.com/indexmap-rs/equivalent |
| erased-serde | 0.4.11 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/erased-serde |
| errno | 0.3.15 | MIT OR Apache-2.0 | Copyright (c) 2014 Chris Wong | https://github.com/lambda-fairy/rust-errno |
| event-listener | 5.4.2 | Apache-2.0 OR MIT |  | https://github.com/smol-rs/event-listener |
| event-listener-strategy | 0.5.4 | Apache-2.0 OR MIT |  | https://github.com/smol-rs/event-listener-strategy |
| fastrand | 2.5.0 | Apache-2.0 OR MIT |  | https://github.com/smol-rs/fastrand |
| fdeflate | 0.3.7 | MIT OR Apache-2.0 |  | https://github.com/image-rs/fdeflate |
| field-offset | 0.3.6 | MIT OR Apache-2.0 | Copyright (c) 2016-2021 Diggory Blake, and other contributors. | https://github.com/Diggsey/rust-field-offset |
| flate2 | 1.1.11 | MIT OR Apache-2.0 | Copyright (c) 2014-2026 Alex Crichton | https://github.com/rust-lang/flate2-rs |
| fnv | 1.0.7 | Apache-2.0 / MIT | Copyright (c) 2017 Contributors | https://github.com/servo/rust-fnv |
| foldhash | 0.2.0 | Zlib | Copyright (c) 2024 Orson Peters | https://github.com/orlp/foldhash |
| foreign-types | 0.3.2 | MIT/Apache-2.0 | Copyright (c) 2017 The foreign-types Developers | https://github.com/sfackler/foreign-types |
| foreign-types | 0.5.0 | MIT/Apache-2.0 | Copyright (c) 2017 The foreign-types Developers | https://github.com/sfackler/foreign-types |
| foreign-types-macros | 0.2.4 | MIT/Apache-2.0 | Copyright (c) 2017 The foreign-types Developers | https://github.com/sfackler/foreign-types |
| foreign-types-shared | 0.1.1 | MIT/Apache-2.0 | Copyright (c) 2017 The foreign-types Developers | https://github.com/sfackler/foreign-types |
| foreign-types-shared | 0.3.1 | MIT/Apache-2.0 | Copyright (c) 2017 The foreign-types Developers | https://github.com/sfackler/foreign-types |
| form_urlencoded | 1.2.3 | MIT OR Apache-2.0 | Copyright (c) 2013-2016 The rust-url developers | https://github.com/servo/rust-url |
| futures-channel | 0.3.34 | MIT OR Apache-2.0 | Copyright (c) 2016 Alex Crichton; Copyright (c) 2017 The Tokio Authors | https://github.com/rust-lang/futures-rs |
| futures-core | 0.3.34 | MIT OR Apache-2.0 | Copyright (c) 2016 Alex Crichton; Copyright (c) 2017 The Tokio Authors | https://github.com/rust-lang/futures-rs |
| futures-executor | 0.3.34 | MIT OR Apache-2.0 | Copyright (c) 2016 Alex Crichton; Copyright (c) 2017 The Tokio Authors | https://github.com/rust-lang/futures-rs |
| futures-io | 0.3.34 | MIT OR Apache-2.0 | Copyright (c) 2016 Alex Crichton; Copyright (c) 2017 The Tokio Authors | https://github.com/rust-lang/futures-rs |
| futures-lite | 2.7.0 | Apache-2.0 OR MIT | Copyright (c) 2016 Alex Crichton; Copyright (c) 2017 The Tokio Authors | https://github.com/smol-rs/futures-lite |
| futures-macro | 0.3.34 | MIT OR Apache-2.0 | Copyright (c) 2016 Alex Crichton; Copyright (c) 2017 The Tokio Authors | https://github.com/rust-lang/futures-rs |
| futures-sink | 0.3.34 | MIT OR Apache-2.0 | Copyright (c) 2016 Alex Crichton; Copyright (c) 2017 The Tokio Authors | https://github.com/rust-lang/futures-rs |
| futures-task | 0.3.34 | MIT OR Apache-2.0 | Copyright (c) 2016 Alex Crichton; Copyright (c) 2017 The Tokio Authors | https://github.com/rust-lang/futures-rs |
| futures-util | 0.3.34 | MIT OR Apache-2.0 | Copyright (c) 2016 Alex Crichton; Copyright (c) 2017 The Tokio Authors | https://github.com/rust-lang/futures-rs |
| gdk | 0.19.0 | MIT |  | https://github.com/gtk-rs/gtk3-rs |
| gdk-pixbuf | 0.22.11 | MIT |  | https://github.com/gtk-rs/gtk-rs-core |
| gdk-pixbuf-sys | 0.22.9 | MIT |  | https://github.com/gtk-rs/gtk-rs-core |
| gdk-sys | 0.19.0 | MIT |  | https://github.com/gtk-rs/gtk3-rs |
| gdkwayland-sys | 0.19.0 | MIT |  | https://github.com/gtk-rs/gtk3-rs |
| gdkx11 | 0.19.0 | MIT |  | https://github.com/gtk-rs/gtk3-rs |
| gdkx11-sys | 0.19.0 | MIT |  | https://github.com/gtk-rs/gtk3-rs |
| generic-array | 0.14.7 | MIT | Copyright (c) 2015 Bartłomiej Kamiński | https://github.com/fizyk20/generic-array.git |
| getrandom | 0.3.4 | MIT OR Apache-2.0 | Copyright (c) 2018-2025 The rust-random Project Developers; Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-random/getrandom |
| getrandom | 0.4.4 | MIT OR Apache-2.0 | Copyright (c) 2018-2026 The rust-random Project Developers; Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-random/getrandom |
| gio | 0.22.11 | MIT |  | https://github.com/gtk-rs/gtk-rs-core |
| gio-sys | 0.22.11 | MIT |  | https://github.com/gtk-rs/gtk-rs-core |
| glib | 0.22.11 | MIT |  | https://github.com/gtk-rs/gtk-rs-core |
| glib-macros | 0.22.11 | MIT |  | https://github.com/gtk-rs/gtk-rs-core |
| glib-sys | 0.22.11 | MIT |  | https://github.com/gtk-rs/gtk-rs-core |
| glob | 0.3.4 | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-lang/glob |
| gobject-sys | 0.22.9 | MIT |  | https://github.com/gtk-rs/gtk-rs-core |
| gtk | 0.19.0 | MIT |  | https://github.com/gtk-rs/gtk3-rs |
| gtk-sys | 0.19.0 | MIT |  | https://github.com/gtk-rs/gtk3-rs |
| gtk3-macros | 0.19.0 | MIT |  | https://github.com/gtk-rs/gtk3-rs |
| hashbrown | 0.12.3 | MIT OR Apache-2.0 | Copyright (c) 2016 Amanieu d'Antras | https://github.com/rust-lang/hashbrown |
| hashbrown | 0.17.2 | MIT OR Apache-2.0 | Copyright (c) 2016 Amanieu d'Antras | https://github.com/rust-lang/hashbrown |
| heck | 0.5.0 | MIT OR Apache-2.0 | Copyright (c) 2015 The Rust Project Developers | https://github.com/withoutboats/heck |
| hermit-abi | 0.5.3 | MIT OR Apache-2.0 |  | https://github.com/hermit-os/hermit-rs |
| hex | 0.4.3 | MIT OR Apache-2.0 | Copyright (c) 2013-2014 The Rust Project Developers.; Copyright (c) 2015-2020 The rust-hex Developers | https://github.com/KokaKiwi/rust-hex |
| hkdf | 0.13.0 | MIT OR Apache-2.0 | Copyright (c) 2015-2018 Vlad Filippov; Copyright (c) 2018-2021 RustCrypto Developers | https://github.com/RustCrypto/KDFs/ |
| hmac | 0.13.0 | MIT OR Apache-2.0 | Copyright (c) 2017 Artyom Pavlov | https://github.com/RustCrypto/MACs |
| html5ever | 0.40.1 | MIT OR Apache-2.0 | Copyright (c) 2014 The html5ever Project Developers | https://github.com/servo/html5ever |
| http | 1.6.0 | MIT OR Apache-2.0 | Copyright 2017 http-rs authors; Copyright (c) 2017 http-rs authors | https://github.com/hyperium/http |
| http-body | 1.1.0 | MIT | Copyright (c) 2019-2026 Sean McArthur & Hyper Contributors | https://github.com/hyperium/http-body |
| http-body-util | 0.1.5 | MIT | Copyright (c) 2019-2026 Sean McArthur & Hyper Contributors | https://github.com/hyperium/http-body |
| http-range | 0.1.6 | MIT | Copyright (c) 2016 Luka Zakrajšek | https://github.com/bancek/rust-http-range.git |
| httparse | 1.10.1 | MIT OR Apache-2.0 | Copyright (c) 2015-2025 Sean McArthur | https://github.com/seanmonstar/httparse |
| httpdate | 1.0.3 | MIT OR Apache-2.0 | Copyright (c) 2016 Pyfisch | https://github.com/pyfisch/httpdate |
| hybrid-array | 0.4.16 | MIT OR Apache-2.0 | Copyright (c) 2022-2026 The RustCrypto Project Developers | https://github.com/RustCrypto/hybrid-array |
| hyper | 1.13.1 | MIT | Copyright (c) 2014-2026 Sean McArthur | https://github.com/hyperium/hyper |
| hyper-tls | 0.6.0 | MIT/Apache-2.0 | Copyright (c) 2017 Sean McArthur | https://github.com/hyperium/hyper-tls |
| hyper-util | 0.1.22 | MIT | Copyright (c) 2023-2025 Sean McArthur | https://github.com/hyperium/hyper-util |
| iana-time-zone | 0.1.65 | MIT OR Apache-2.0 | Copyright 2020 Andrew Straw; Copyright (c) 2020 Andrew D. Straw | https://github.com/strawlab/iana-time-zone |
| iana-time-zone-haiku | 0.1.2 | MIT OR Apache-2.0 | Copyright 2020 Andrew Straw; Copyright (c) 2020 Andrew D. Straw | https://github.com/strawlab/iana-time-zone |
| ico | 0.6.0 | MIT | Copyright (c) 2018 Matthew D. Steele | https://github.com/mdsteele/rust-ico |
| icu_collections | 2.4.0 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| icu_locale_core | 2.4.0 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| icu_normalizer | 2.4.0 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| icu_normalizer_data | 2.4.0 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| icu_properties | 2.4.0 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| icu_properties_data | 2.4.0 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| icu_provider | 2.4.0 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| ident_case | 1.0.1 | MIT/Apache-2.0 |  | https://github.com/TedDriggs/ident_case |
| idna | 1.1.0 | MIT OR Apache-2.0 | Copyright (c) 2013-2025 The rust-url developers | https://github.com/servo/rust-url/ |
| idna_adapter | 1.2.2 | Apache-2.0 OR MIT | Copyright (c) The rust-url developers | https://github.com/hsivonen/idna_adapter |
| if-addrs | 0.16.0 | MIT OR BSD-3-Clause | Copyright 2018 MaidSafe.net limited.; Copyright 2020 messense | https://github.com/messense/if-addrs |
| indexmap | 1.9.3 | Apache-2.0 OR MIT | Copyright (c) 2016--2017 | https://github.com/bluss/indexmap |
| indexmap | 2.14.2 | Apache-2.0 OR MIT | Copyright (c) 2016--2017 | https://github.com/indexmap-rs/indexmap |
| infer | 0.22.0 | MIT | Copyright (c) 2019 Bojan | https://github.com/bojand/infer |
| inotify | 0.11.5 | ISC | Copyright (c) Hanno Braun and contributors | https://github.com/hannobraun/inotify-rs |
| inotify-sys | 0.1.8 | ISC | Copyright (c) Hanno Braun and contributors | https://github.com/hannobraun/inotify-sys |
| inout | 0.2.6 | MIT OR Apache-2.0 | Copyright (c) 2022-2025 The RustCrypto Project Developers; Copyright (c) 2022 Artyom Pavlov | https://github.com/RustCrypto/utils |
| ipnet | 2.12.3 | MIT OR Apache-2.0 | Copyright 2017 Juniper Networks, Inc. | https://github.com/krisprice/ipnet |
| is-docker | 0.2.0 | MIT | Copyright (c) 2023 Sean Larkin | https://github.com/TheLarkInn/is-docker |
| is-wsl | 0.4.0 | MIT | Copyright (c) 2023 Sean Larkin | https://github.com/TheLarkInn/is-wsl |
| itoa | 1.0.19 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/itoa |
| javascriptcore-rs | 2.1.0 | MIT | Copyright (c) 2013-2021, The Gtk-rs Project Developers.; Copyright (c) 2021, Tauri Programme within The Commons Conservancy. | https://github.com/tauri-apps/javascriptcore-rs |
| javascriptcore-rs-sys | 2.1.0 | MIT | Copyright (c) 2013-2017, The Gtk-rs Project Developers. | https://github.com/tauri-apps/javascriptcore-rs |
| jiff | 0.2.46 | Unlicense OR MIT | Copyright (c) 2015 Andrew Gallant | https://github.com/BurntSushi/jiff |
| jiff | 1.1.1 | Unlicense OR MIT | Copyright (c) 2015 Andrew Gallant | https://github.com/BurntSushi/jiff |
| jiff-core | 0.1.8 | Unlicense OR MIT | Copyright (c) 2015 Andrew Gallant | https://github.com/BurntSushi/jiff |
| jiff-core | 1.1.1 | Unlicense OR MIT | Copyright (c) 2015 Andrew Gallant | https://github.com/BurntSushi/jiff |
| jiff-static | 0.2.46 | Unlicense OR MIT | Copyright (c) 2015 Andrew Gallant | https://github.com/BurntSushi/jiff |
| jiff-static | 1.1.1 | Unlicense OR MIT | Copyright (c) 2015 Andrew Gallant | https://github.com/BurntSushi/jiff |
| jiff-tzdb | 0.1.10 | Unlicense OR MIT | Copyright (c) 2015 Andrew Gallant | https://github.com/BurntSushi/jiff |
| jiff-tzdb | 1.0.0 | Unlicense OR MIT | Copyright (c) 2015 Andrew Gallant | https://github.com/BurntSushi/jiff |
| jiff-tzdb-platform | 0.1.3 | Unlicense OR MIT | Copyright (c) 2015 Andrew Gallant | https://github.com/BurntSushi/jiff |
| jiff-tzdb-platform | 1.0.0 | Unlicense OR MIT | Copyright (c) 2015 Andrew Gallant | https://github.com/BurntSushi/jiff |
| jni | 0.21.1 | MIT/Apache-2.0 | Copyright (c) 2016 Prevoty, Inc. and jni-rs contributors | https://github.com/jni-rs/jni-rs |
| jni-sys | 0.3.1 | MIT OR Apache-2.0 | Copyright (c) 2015 The rust-jni-sys Developers | https://github.com/jni-rs/jni-sys |
| jni-sys | 0.4.1 | MIT OR Apache-2.0 | Copyright (c) 2015 The rust-jni-sys Developers | https://github.com/jni-rs/jni-sys |
| jni-sys-macros | 0.4.1 | MIT OR Apache-2.0 |  | https://github.com/jni-rs/jni-sys |
| js-sys | 0.3.107 | MIT OR Apache-2.0 | Copyright (c) 2014 Alex Crichton | https://github.com/wasm-bindgen/wasm-bindgen/tree/master/crates/js-sys |
| json-patch | 5.0.0 | MIT/Apache-2.0 | Copyright (c) 2017 Ivan Dubrov | https://github.com/idubrov/json-patch |
| jsonptr | 0.8.2 | MIT OR Apache-2.0 | Copyright 2024 Chance Dinkins; Copyright (c) 2022 Chance Dinkins | https://github.com/chanced/jsonptr |
| keyboard-types | 0.8.3 | MIT OR Apache-2.0 | Copyright (c) 2017 Pyfisch | https://github.com/rust-windowing/keyboard-types |
| keyring | 4.2.0 | MIT OR Apache-2.0 | Copyright [2017] [keyring developers]; Copyright (c) 2016 keyring Developers | https://github.com/open-source-cooperative/keyring-rs |
| keyring-core | 1.1.0 | MIT OR Apache-2.0 | Copyright [2017] [keyring developers]; Copyright (c) 2016 keyring Developers | https://github.com/open-source-cooperative/keyring-core.git |
| kqueue | 1.2.1 | MIT | Copyright (c) 2016 William Orr <will@worrbase.com> | https://gitlab.com/rust-kqueue/rust-kqueue |
| kqueue-sys | 1.1.2 | MIT | Copyright (c) 2016 William Orr <will@worrbase.com> | https://gitlab.com/rust-kqueue/rust-kqueue-sys |
| libappindicator | 0.10.0 | Apache-2.0 OR MIT | Copyright (c) 2017-2021 qDot; Copyright (c) 2021 Tauri Apps Contributors | https://crates.io/crates/libappindicator |
| libappindicator-sys | 0.10.0 | Apache-2.0 OR MIT |  | https://crates.io/crates/libappindicator-sys |
| libc | 0.2.191 | MIT OR Apache-2.0 | Copyright (c) The Rust Project Developers | https://github.com/rust-lang/libc |
| libdbus-sys | 0.2.7 | Apache-2.0/MIT | Copyright 2014-2018 David Henningsson <diwic@ubuntu.com> and other contributors; Copyright (c) 2014-2018 David Henningsson <diwic@ubuntu.com> and other contributors | https://github.com/diwic/dbus-rs |
| libloading | 0.9.1 | ISC | Copyright © 2015, Simonas Kazlauskas | https://github.com/nagisa/rust_libloading/ |
| libredox | 0.1.25 | MIT | Copyright (c) 2023 4lDO2 | https://gitlab.redox-os.org/redox-os/libredox.git |
| link-section | 0.19.4 | Apache-2.0 OR MIT |  | https://github.com/mmastrac/linktime |
| linux-raw-sys | 0.12.1 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |  | https://github.com/sunfishcode/linux-raw-sys |
| litemap | 0.8.3 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| lock_api | 0.4.14 | MIT OR Apache-2.0 | Copyright (c) 2016 The Rust Project Developers | https://github.com/Amanieu/parking_lot |
| log | 0.4.35 | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-lang/log |
| markup5ever | 0.40.0 | MIT OR Apache-2.0 | Copyright (c) 2014 The html5ever Project Developers | https://github.com/servo/html5ever |
| matchit | 0.8.4 | MIT AND BSD-3-Clause | Copyright (c) 2022 Ibraheem Ahmed; Copyright (c) 2013, Julien Schmidt | https://github.com/ibraheemdev/matchit |
| memchr | 2.8.4 | Unlicense OR MIT | Copyright (c) 2015 Andrew Gallant | https://github.com/BurntSushi/memchr |
| memoffset | 0.9.1 | MIT | Copyright (c) 2017 Gilad Naaman | https://github.com/Gilnaa/memoffset |
| mime | 0.3.18 | MIT OR Apache-2.0 | Copyright (c) 2014 Sean McArthur | https://github.com/hyperium/mime |
| miniz_oxide | 0.8.9 | MIT OR Zlib OR Apache-2.0 | Copyright 2013-2014 RAD Game Tools and Valve Software; Copyright 2010-2014 Rich Geldreich and Tenacious Software LLC; Copyright (c) 2017 Frommi | https://github.com/Frommi/miniz_oxide/tree/master/miniz_oxide |
| miniz_oxide | 0.9.1 | MIT OR Zlib OR Apache-2.0 | Copyright 2013-2014 RAD Game Tools and Valve Software; Copyright 2010-2014 Rich Geldreich and Tenacious Software LLC; Copyright (c) 2017 Frommi | https://github.com/Frommi/miniz_oxide/tree/master/miniz_oxide |
| mio | 1.2.5 | MIT | Copyright (c) 2014 Carl Lerche and other MIO contributors | https://github.com/tokio-rs/mio |
| muda | 0.22.2 | Apache-2.0 OR MIT | Copyright (c) 2022-2022 Tauri Programme within The Commons Conservancy | https://github.com/tauri-apps/muda |
| native-tls | 0.2.18 | MIT OR Apache-2.0 | Copyright (c) 2016 The rust-native-tls Developers | https://github.com/rust-native-tls/rust-native-tls |
| ndk | 0.9.0 | MIT OR Apache-2.0 |  | https://github.com/rust-mobile/ndk |
| ndk-context | 0.1.1 | MIT OR Apache-2.0 |  | https://github.com/rust-windowing/android-ndk-rs |
| ndk-sys | 0.6.0+11769913 | MIT OR Apache-2.0 |  | https://github.com/rust-mobile/ndk |
| new_debug_unreachable | 1.0.6 | MIT | Copyright (c) 2015 Jonathan Reem | https://github.com/mbrubeck/rust-debug-unreachable |
| notify | 8.2.2 | CC0-1.0 |  | https://github.com/notify-rs/notify.git |
| notify-types | 2.3.1 | MIT OR Apache-2.0 | Copyright 2023 Notify Contributors; Copyright (c) 2023 Notify Contributors | https://github.com/notify-rs/notify.git |
| num | 0.4.3 | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-num/num |
| num-bigint | 0.4.8 | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-num/num-bigint |
| num-complex | 0.4.6 | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-num/num-complex |
| num-conv | 0.2.2 | MIT OR Apache-2.0 | Copyright (c) Jacob Pratt | https://github.com/jhpratt/num-conv |
| num-integer | 0.1.47 | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-num/num-integer |
| num-iter | 0.1.46 | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-num/num-iter |
| num-rational | 0.4.2 | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-num/num-rational |
| num-traits | 0.2.19 | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-num/num-traits |
| num_enum | 0.7.6 | BSD-3-Clause OR MIT OR Apache-2.0 | Copyright (c) 2018, Daniel Wagner-Hall | https://github.com/illicitonion/num_enum |
| num_enum_derive | 0.7.6 | BSD-3-Clause OR MIT OR Apache-2.0 | Copyright (c) 2018, Daniel Wagner-Hall | https://github.com/illicitonion/num_enum |
| objc2 | 0.6.5 | MIT |  | https://github.com/madsmtm/objc2 |
| objc2-app-kit | 0.3.2 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| objc2-cloud-kit | 0.3.2 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| objc2-core-data | 0.3.2 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| objc2-core-foundation | 0.3.2 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| objc2-core-graphics | 0.3.2 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| objc2-core-image | 0.3.2 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| objc2-core-location | 0.3.2 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| objc2-core-services | 0.3.2 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| objc2-core-text | 0.3.2 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| objc2-encode | 4.1.0 | MIT |  | https://github.com/madsmtm/objc2 |
| objc2-exception-helper | 0.1.1 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| objc2-foundation | 0.3.2 | MIT |  | https://github.com/madsmtm/objc2 |
| objc2-io-surface | 0.3.2 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| objc2-quartz-core | 0.3.2 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| objc2-ui-kit | 0.3.2 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| objc2-uniform-type-identifiers | 0.3.2 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| objc2-user-notifications | 0.3.2 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| objc2-web-kit | 0.3.2 | Zlib OR Apache-2.0 OR MIT |  | https://github.com/madsmtm/objc2 |
| once_cell | 1.21.4 | MIT OR Apache-2.0 |  | https://github.com/matklad/once_cell |
| open | 5.4.5 | MIT | Copyright © `2015` `Sebastian Thiel` | https://github.com/Byron/open-rs |
| openssl | 0.10.82 | Apache-2.0 | Copyright 2011-2017 Google Inc. | https://github.com/rust-openssl/rust-openssl |
| openssl-macros | 0.1.2 | MIT OR Apache-2.0 | Copyright (c) 2022 Steven Fackler | https://github.com/rust-openssl/rust-openssl |
| openssl-probe | 0.2.2 | MIT OR Apache-2.0 | Copyright (c) 2014 Alex Crichton | https://github.com/rustls/openssl-probe |
| openssl-sys | 0.9.118 | MIT | Copyright (c) 2014 Alex Crichton | https://github.com/rust-openssl/rust-openssl |
| option-ext | 0.2.0 | MPL-2.0 |  | https://github.com/soc/option-ext.git |
| ordered-stream | 0.2.0 | MIT OR Apache-2.0 |  | https://github.com/danieldg/ordered-stream |
| pango | 0.22.9 | MIT |  | https://github.com/gtk-rs/gtk-rs-core |
| pango-sys | 0.22.11 | MIT |  | https://github.com/gtk-rs/gtk-rs-core |
| parking | 2.2.1 | Apache-2.0 OR MIT | Copyright 2014-2020 The Rust Project Developers | https://github.com/smol-rs/parking |
| parking_lot | 0.12.5 | MIT OR Apache-2.0 | Copyright (c) 2016 The Rust Project Developers | https://github.com/Amanieu/parking_lot |
| parking_lot_core | 0.9.12 | MIT OR Apache-2.0 | Copyright (c) 2016 The Rust Project Developers | https://github.com/Amanieu/parking_lot |
| percent-encoding | 2.3.2 | MIT OR Apache-2.0 | Copyright (c) 2013-2025 The rust-url developers | https://github.com/servo/rust-url/ |
| phf | 0.14.0 | MIT | Copyright (c) 2014-2022 Steven Fackler, Yuki Okushi | https://github.com/rust-phf/rust-phf |
| phf_generator | 0.14.0 | MIT | Copyright (c) 2014-2022 Steven Fackler, Yuki Okushi | https://github.com/rust-phf/rust-phf |
| phf_macros | 0.14.0 | MIT | Copyright (c) 2014-2022 Steven Fackler, Yuki Okushi | https://github.com/rust-phf/rust-phf |
| phf_shared | 0.14.0 | MIT | Copyright (c) 2014-2022 Steven Fackler, Yuki Okushi | https://github.com/rust-phf/rust-phf |
| pin-project-lite | 0.2.19 | Apache-2.0 OR MIT |  | https://github.com/taiki-e/pin-project-lite |
| piper | 0.2.5 | MIT OR Apache-2.0 |  | https://github.com/smol-rs/piper |
| plist | 1.10.5 | MIT | Copyright (c) 2015 Edward Barnard | https://github.com/ebarnard/rust-plist/ |
| png | 0.18.1 | MIT OR Apache-2.0 | Copyright (c) 2015 nwin | https://github.com/image-rs/image-png |
| polling | 3.12.0 | Apache-2.0 OR MIT |  | https://github.com/smol-rs/polling |
| portable-atomic | 1.15.0 | Apache-2.0 OR MIT |  | https://github.com/taiki-e/portable-atomic |
| portable-atomic-util | 0.2.8 | Apache-2.0 OR MIT |  | https://github.com/taiki-e/portable-atomic-util |
| potential_utf | 0.1.6 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| powerfmt | 0.2.1 | MIT OR Apache-2.0 | Copyright 2023 Jacob Pratt et al.; Copyright (c) 2023 Jacob Pratt et al. | https://github.com/jhpratt/powerfmt |
| ppv-lite86 | 0.2.21 | MIT OR Apache-2.0 | Copyright 2019 The CryptoCorrosion Contributors; Copyright (c) 2019 The CryptoCorrosion Contributors | https://github.com/cryptocorrosion/cryptocorrosion |
| precomputed-hash | 0.1.1 | MIT | Copyright (c) 2017 Emilio Cobos Álvarez | https://github.com/emilio/precomputed-hash |
| proc-macro-crate | 3.5.0 | MIT OR Apache-2.0 |  | https://github.com/bkchr/proc-macro-crate |
| proc-macro2 | 1.0.107 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/proc-macro2 |
| qrcode | 0.15.0 | MIT OR Apache-2.0 | Copyright (c) 2016 kennytm | https://github.com/kennytm/qrcode-rust |
| quick-xml | 0.42.0 | MIT | Copyright (c) 2016 Johann Tuffe | https://github.com/tafia/quick-xml |
| quote | 1.0.47 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/quote |
| r-efi | 5.3.0 | MIT OR Apache-2.0 OR LGPL-2.1-or-later |  | https://github.com/r-efi/r-efi |
| r-efi | 7.2.0 | MIT OR Apache-2.0 OR LGPL-2.1-or-later |  | https://github.com/r-efi/r-efi |
| rand | 0.9.5 | MIT OR Apache-2.0 | Copyright 2018 Developers of the Rand project; Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-random/rand |
| rand_chacha | 0.9.0 | MIT OR Apache-2.0 | Copyright 2018 Developers of the Rand project; Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-random/rand |
| rand_core | 0.9.5 | MIT OR Apache-2.0 | Copyright 2018 Developers of the Rand project; Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-random/rand |
| raw-window-handle | 0.6.2 | MIT OR Apache-2.0 OR Zlib | Copyright (c) 2019 Osspial; Copyright (c) 2020 Osspial | https://github.com/rust-windowing/raw-window-handle |
| redox_syscall | 0.5.18 | MIT | Copyright (c) 2017 Redox OS Developers | https://gitlab.redox-os.org/redox-os/syscall |
| redox_users | 0.5.3 | MIT | Copyright (c) 2017 Jose Narvaez | https://gitlab.redox-os.org/redox-os/users |
| ref-cast | 1.0.27 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/ref-cast |
| ref-cast-impl | 1.0.27 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/ref-cast |
| regex | 1.13.2 | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-lang/regex |
| regex-automata | 0.4.19 | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-lang/regex |
| regex-syntax | 0.8.12 | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | https://github.com/rust-lang/regex |
| reqwest | 0.13.5 | MIT OR Apache-2.0 | Copyright 2016 Sean McArthur; Copyright (c) 2016-2026 Sean McArthur | https://github.com/seanmonstar/reqwest |
| rfd | 0.18.0 | MIT | Copyright (c) 2022 Bartłomiej Maryńczak | https://github.com/PolyMeilex/rfd |
| rustc-hash | 2.1.4 | Apache-2.0 OR MIT |  | https://github.com/rust-lang/rustc-hash |
| rustix | 1.1.6 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |  | https://github.com/bytecodealliance/rustix |
| rustls-pki-types | 1.16.0 | MIT OR Apache-2.0 | Copyright 2023 Dirkjan Ochtman; Copyright (c) 2023 Dirkjan Ochtman <dirkjan@ochtman.nl> | https://github.com/rustls/pki-types |
| rustversion | 1.0.23 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/rustversion |
| ryu | 1.0.23 | Apache-2.0 OR BSL-1.0 |  | https://github.com/dtolnay/ryu |
| same-file | 1.0.6 | Unlicense/MIT | Copyright (c) 2017 Andrew Gallant | https://github.com/BurntSushi/same-file |
| schannel | 0.1.31 | MIT | Copyright (c) 2015 steffengy | https://github.com/steffengy/schannel-rs |
| schemars | 0.8.22 | MIT | Copyright (c) 2019 Graham Esau | https://github.com/GREsau/schemars |
| schemars | 0.9.0 | MIT | Copyright (c) 2019 Graham Esau | https://github.com/GREsau/schemars |
| schemars | 1.2.3 | MIT | Copyright (c) 2019 Graham Esau | https://github.com/GREsau/schemars |
| schemars_derive | 0.8.22 | MIT | Copyright (c) 2019 Graham Esau | https://github.com/GREsau/schemars |
| scopeguard | 1.2.0 | MIT OR Apache-2.0 | Copyright (c) 2016-2019 Ulrik Sverdrup "bluss" and scopeguard developers | https://github.com/bluss/scopeguard |
| secret-service | 5.2.0 | MIT OR Apache-2.0 | Copyright (c) 2025 secret-service Developers | https://github.com/hwchen/secret-service-rs.git |
| security-framework | 3.7.0 | MIT OR Apache-2.0 | Copyright (c) 2015 Steven Fackler | https://github.com/kornelski/rust-security-framework |
| security-framework-sys | 2.17.0 | MIT OR Apache-2.0 | Copyright (c) 2015 Steven Fackler | https://github.com/kornelski/rust-security-framework |
| selectors | 0.41.0 | MPL-2.0 |  | https://github.com/servo/stylo |
| semver | 1.0.28 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/semver |
| serde | 1.0.230 | MIT OR Apache-2.0 |  | https://github.com/serde-rs/serde |
| serde-untagged | 0.1.9 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/serde-untagged |
| serde_core | 1.0.230 | MIT OR Apache-2.0 |  | https://github.com/serde-rs/serde |
| serde_derive | 1.0.230 | MIT OR Apache-2.0 |  | https://github.com/serde-rs/serde |
| serde_derive_internals | 0.29.1 | MIT OR Apache-2.0 |  | https://github.com/serde-rs/serde |
| serde_json | 1.0.157 | MIT OR Apache-2.0 |  | https://github.com/serde-rs/json |
| serde_path_to_error | 0.1.20 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/path-to-error |
| serde_repr | 0.1.21 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/serde-repr |
| serde_spanned | 1.1.3 | MIT OR Apache-2.0 | Copyright Individual contributors; Copyright (c) Individual contributors | https://github.com/toml-rs/toml |
| serde_urlencoded | 0.7.1 | MIT/Apache-2.0 | Copyright (c) 2016 Anthony Ramine | https://github.com/nox/serde_urlencoded |
| serde_with | 3.25.0 | MIT OR Apache-2.0 | Copyright (c) 2015 | https://github.com/jonasbb/serde_with/ |
| serde_with_macros | 3.25.0 | MIT OR Apache-2.0 | Copyright (c) 2015 | https://github.com/jonasbb/serde_with/ |
| serialize-to-javascript | 0.1.2 | MIT OR Apache-2.0 | Copyright (c) 2021 Chip Reed | https://github.com/chippers/serialize-to-javascript |
| serialize-to-javascript-impl | 0.1.2 | MIT OR Apache-2.0 | Copyright (c) 2021 Chip Reed | https://github.com/chippers/serialize-to-javascript |
| servo_arc | 0.5.0 | MIT OR Apache-2.0 |  | https://github.com/servo/stylo |
| sha1 | 0.10.7 | MIT OR Apache-2.0 | Copyright (c) 2006-2009 Graydon Hoare; Copyright (c) 2009-2013 Mozilla Foundation; Copyright (c) 2016 Artyom Pavlov | https://github.com/RustCrypto/hashes |
| sha2 | 0.11.3 | MIT OR Apache-2.0 | Copyright (c) 2016-2026 The RustCrypto Project Developers; Copyright (c) 2016 Artyom Pavlov; Copyright (c) 2009-2013 Mozilla Foundation | https://github.com/RustCrypto/hashes |
| signal-hook-registry | 1.4.9 | MIT OR Apache-2.0 | Copyright (c) 2017 tokio-jsonrpc developers | https://github.com/vorner/signal-hook |
| simd-adler32 | 0.3.10 | MIT | Copyright (c) [2021] [Marvin Countryman] | https://github.com/mcountryman/simd-adler32 |
| siphasher | 1.0.4 | MIT OR Apache-2.0 | Copyright 2012-2016 The Rust Project Developers.; Copyright 2016-2026 Frank Denis. | https://github.com/jedisct1/rust-siphash |
| slab | 0.4.12 | MIT | Copyright (c) 2019 Carl Lerche | https://github.com/tokio-rs/slab |
| smallvec | 1.16.6 | MIT OR Apache-2.0 | Copyright (c) 2018 The Servo Project Developers | https://github.com/smallvec/smallvec |
| socket2 | 0.6.5 | MIT OR Apache-2.0 | Copyright (c) 2014 Alex Crichton | https://github.com/rust-lang/socket2 |
| softbuffer | 0.4.8 | MIT OR Apache-2.0 | Copyright 2022 Kirill Chibisov | https://github.com/rust-windowing/softbuffer |
| soup3 | 0.9.0 | MIT | Copyright (c) 2013-2017, The Gtk-rs Project Developers. | https://gitlab.gnome.org/World/Rust/soup3-rs |
| soup3-sys | 0.9.0 | MIT | Copyright (c) 2013-2017, The Gtk-rs Project Developers. | https://gitlab.gnome.org/World/Rust/soup3-rs |
| stable_deref_trait | 1.2.1 | MIT OR Apache-2.0 | Copyright (c) 2017 Robert Grosse | https://github.com/storyyeller/stable_deref_trait |
| string_cache | 0.11.0 | MIT OR Apache-2.0 | Copyright (c) 2012-2013 Mozilla Foundation | https://github.com/servo/string-cache |
| strsim | 0.11.1 | MIT | Copyright (c) 2015 Danny Guo; Copyright (c) 2016 Titus Wormer <tituswormer@gmail.com>; Copyright (c) 2018 Akash Kurdekar | https://github.com/rapidfuzz/strsim-rs |
| swift-rs | 1.0.9 | MIT OR Apache-2.0 | Copyright 2023 The swift-rs developers; Copyright (c) 2023 The swift-rs Developers | https://github.com/Brendonovich/swift-rs |
| syn | 2.0.119 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/syn |
| syn | 3.0.10 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/syn |
| sync_wrapper | 1.0.3 | Apache-2.0 |  | https://github.com/Actyx/sync_wrapper |
| synstructure | 0.14.0 | MIT | Copyright 2016 Nika Layzell | https://github.com/mystor/synstructure |
| system-configuration | 0.8.0 | MIT OR Apache-2.0 | Copyright (c) 2024 Mullvad VPN AB | https://github.com/mullvad/system-configuration-rs |
| system-configuration-sys | 0.6.0 | MIT OR Apache-2.0 | Copyright (c) 2024 Mullvad VPN AB | https://github.com/mullvad/system-configuration-rs |
| tao | 0.38.0 | Apache-2.0 |  | https://github.com/tauri-apps/tao |
| tao-macros | 0.1.4 | MIT OR Apache-2.0 | Copyright (c) 2022 - Present Tauri Apps Contributors | https://github.com/tauri-apps/tao |
| tauri | 2.13.0 | Apache-2.0 OR MIT | Copyright (c) 2017 - Present Tauri Apps Contributors | https://github.com/tauri-apps/tauri |
| tauri-codegen | 2.8.0 | Apache-2.0 OR MIT | Copyright (c) 2017 - Present Tauri Apps Contributors | https://github.com/tauri-apps/tauri |
| tauri-macros | 2.8.0 | Apache-2.0 OR MIT | Copyright (c) 2017 - Present Tauri Apps Contributors | https://github.com/tauri-apps/tauri |
| tauri-plugin-dialog | 2.9.0 | Apache-2.0 OR MIT | Copyright (c) 2017 - Present Tauri Apps Contributors | https://github.com/tauri-apps/plugins-workspace |
| tauri-plugin-fs | 2.8.0 | Apache-2.0 OR MIT | Copyright (c) 2017 - Present Tauri Apps Contributors | https://github.com/tauri-apps/plugins-workspace |
| tauri-plugin-opener | 2.7.3 | Apache-2.0 OR MIT | Copyright (c) 2017 - Present Tauri Apps Contributors | https://github.com/tauri-apps/plugins-workspace |
| tauri-runtime | 2.13.0 | Apache-2.0 OR MIT | Copyright (c) 2017 - Present Tauri Apps Contributors | https://github.com/tauri-apps/tauri |
| tauri-runtime-wry | 2.13.0 | Apache-2.0 OR MIT | Copyright (c) 2017 - Present Tauri Apps Contributors | https://github.com/tauri-apps/tauri |
| tauri-utils | 2.11.0 | Apache-2.0 OR MIT | Copyright (c) 2017 - Present Tauri Apps Contributors | https://github.com/tauri-apps/tauri |
| tempfile | 3.27.0 | MIT OR Apache-2.0 | Copyright (c) 2015 Steven Allen | https://github.com/Stebalien/tempfile |
| tendril | 0.5.1 | MIT OR Apache-2.0 | Copyright (c) 2015 Keegan McAllister | https://github.com/servo/html5ever |
| thiserror | 1.0.69 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/thiserror |
| thiserror | 2.0.21 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/thiserror |
| thiserror-impl | 1.0.69 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/thiserror |
| thiserror-impl | 2.0.21 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/thiserror |
| time | 0.3.55 | MIT OR Apache-2.0 | Copyright (c) Jacob Pratt et al. | https://github.com/time-rs/time |
| time-core | 0.1.9 | MIT OR Apache-2.0 | Copyright (c) Jacob Pratt et al. | https://github.com/time-rs/time |
| time-macros | 0.2.32 | MIT OR Apache-2.0 | Copyright (c) Jacob Pratt et al. | https://github.com/time-rs/time |
| tinystr | 0.8.5 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| tinyvec | 1.13.3 | Zlib OR Apache-2.0 OR MIT | Copyright (c) 2019 Daniel "Lokathor" Gee. | https://github.com/Lokathor/tinyvec |
| tokio | 1.54.1 | MIT | Copyright (c) Tokio Contributors | https://github.com/tokio-rs/tokio |
| tokio-macros | 2.7.2 | MIT | Copyright (c) 2019 Yoshua Wuyts; Copyright (c) Tokio Contributors | https://github.com/tokio-rs/tokio |
| tokio-native-tls | 0.3.1 | MIT | Copyright (c) 2019 Tokio Contributors | https://github.com/tokio-rs/tls |
| tokio-tungstenite | 0.29.0 | MIT | Copyright (c) 2017 Daniel Abramov; Copyright (c) 2017 Alexey Galakhov | https://github.com/snapview/tokio-tungstenite |
| tokio-util | 0.7.20 | MIT | Copyright (c) Tokio Contributors | https://github.com/tokio-rs/tokio |
| toml | 1.2.3+spec-1.1.0 | MIT OR Apache-2.0 | Copyright Individual contributors; Copyright (c) Individual contributors | https://github.com/toml-rs/toml |
| toml_datetime | 1.1.3+spec-1.1.0 | MIT OR Apache-2.0 | Copyright Individual contributors; Copyright (c) Individual contributors | https://github.com/toml-rs/toml |
| toml_edit | 0.25.21+spec-1.1.0 | MIT OR Apache-2.0 | Copyright Individual contributors; Copyright (c) Individual contributors | https://github.com/toml-rs/toml |
| toml_parser | 1.1.7+spec-1.1.0 | MIT OR Apache-2.0 | Copyright Individual contributors; Copyright (c) Individual contributors | https://github.com/toml-rs/toml |
| toml_writer | 1.2.0+spec-1.1.0 | MIT OR Apache-2.0 | Copyright Individual contributors; Copyright (c) Individual contributors | https://github.com/toml-rs/toml |
| tower | 0.5.3 | MIT | Copyright (c) 2019 Tower Contributors | https://github.com/tower-rs/tower |
| tower-http | 0.6.11 | MIT | Copyright (c) 2019-2021 Tower Contributors | https://github.com/tower-rs/tower-http |
| tower-layer | 0.3.3 | MIT | Copyright (c) 2019 Tower Contributors | https://github.com/tower-rs/tower |
| tower-service | 0.3.3 | MIT | Copyright (c) 2019 Tower Contributors | https://github.com/tower-rs/tower |
| tracing | 0.1.44 | MIT | Copyright (c) 2019 Tokio Contributors | https://github.com/tokio-rs/tracing |
| tracing-attributes | 0.1.31 | MIT | Copyright (c) 2019 Tokio Contributors | https://github.com/tokio-rs/tracing |
| tracing-core | 0.1.36 | MIT | Copyright (c) 2019 Tokio Contributors | https://github.com/tokio-rs/tracing |
| trash | 5.4.0 | MIT | Copyright 2019 Artúr Barnabás Kovács | https://github.com/ArturKovacs/trash |
| tray-icon | 0.27.0 | MIT OR Apache-2.0 | Copyright (c) 2022-2022 Tauri Programme within The Commons Conservancy | https://github.com/tauri-apps/tray-icon |
| try-lock | 0.2.5 | MIT | Copyright (c) 2018-2023 Sean McArthur; Copyright (c) 2016 Alex Crichton | https://github.com/seanmonstar/try-lock |
| tungstenite | 0.29.0 | MIT OR Apache-2.0 | Copyright (c) 2017 Alexey Galakhov; Copyright (c) 2016 Jason Housley | https://github.com/snapview/tungstenite-rs |
| typeid | 1.0.3 | MIT OR Apache-2.0 |  | https://github.com/dtolnay/typeid |
| typenum | 1.20.1 | MIT OR Apache-2.0 | Copyright 2014 Paho Lurie-Gregg; Copyright (c) 2014 Paho Lurie-Gregg | https://github.com/paholg/typenum |
| uds_windows | 1.2.1 | MIT | Copyright (c) Microsoft Corporation. All rights reserved. | https://github.com/haraldh/rust_uds_windows |
| unicode-ident | 1.0.27 | (MIT OR Apache-2.0) AND Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 1991-2023 Unicode, Inc. | https://github.com/dtolnay/unicode-ident |
| unicode-segmentation | 1.14.0 | MIT OR Apache-2.0 | Copyright (c) 2015 The Rust Project Developers | https://github.com/unicode-rs/unicode-segmentation |
| url | 2.5.9 | MIT OR Apache-2.0 | Copyright (c) 2013-2025 The rust-url developers | https://github.com/servo/rust-url |
| urlencoding | 2.1.3 | MIT | © 2016 Bertram Truong; © 2021 Kornel Lesiński | https://github.com/kornelski/rust_urlencoding |
| urlpattern | 0.6.0 | MIT | Copyright (c) 2021 the Deno authors | https://github.com/denoland/rust-urlpattern |
| utf8_iter | 1.1.0 | Apache-2.0 OR MIT | Copyright Mozilla Foundation | https://github.com/hsivonen/utf8_iter |
| utf_types | 1.0.0 | Apache-2.0 OR MIT | Copyright Mozilla Foundation | https://github.com/hsivonen/utf_types |
| uuid | 1.29.3 | Apache-2.0 OR MIT | Copyright (c) 2014 The Rust Project Developers; Copyright (c) 2018 Ashley Mannix, Christopher Armstrong, Dylan DPC, Hunar Roop Kahlon | https://github.com/uuid-rs/uuid |
| walkdir | 2.5.1 | Unlicense/MIT | Copyright (c) 2015 Andrew Gallant | https://github.com/BurntSushi/walkdir |
| want | 0.3.2 | MIT | Copyright (c) 2018-2019 Sean McArthur | https://github.com/seanmonstar/want |
| wasi | 0.11.1+wasi-snapshot-preview1 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |  | https://github.com/bytecodealliance/wasi |
| wasip2 | 1.0.4+wasi-0.2.12 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |  | https://github.com/bytecodealliance/wasi-rs |
| wasm-bindgen | 0.2.130 | MIT OR Apache-2.0 | Copyright (c) 2014 Alex Crichton | https://github.com/wasm-bindgen/wasm-bindgen |
| wasm-bindgen-futures | 0.4.80 | MIT OR Apache-2.0 | Copyright (c) 2014 Alex Crichton | https://github.com/wasm-bindgen/wasm-bindgen/tree/master/crates/futures |
| wasm-bindgen-macro | 0.2.130 | MIT OR Apache-2.0 | Copyright (c) 2014 Alex Crichton | https://github.com/wasm-bindgen/wasm-bindgen/tree/master/crates/macro |
| wasm-bindgen-macro-support | 0.2.130 | MIT OR Apache-2.0 | Copyright (c) 2014 Alex Crichton | https://github.com/wasm-bindgen/wasm-bindgen/tree/main/crates/macro-support |
| wasm-bindgen-shared | 0.2.130 | MIT OR Apache-2.0 | Copyright (c) 2014 Alex Crichton | https://github.com/wasm-bindgen/wasm-bindgen/tree/master/crates/shared |
| wasm-streams | 0.5.0 | MIT OR Apache-2.0 |  | https://github.com/MattiasBuelens/wasm-streams/ |
| web-sys | 0.3.107 | MIT OR Apache-2.0 | Copyright (c) 2014 Alex Crichton | https://github.com/wasm-bindgen/wasm-bindgen/tree/master/crates/web-sys |
| web-time | 1.1.0 | MIT OR Apache-2.0 | Copyright 2023 dAxpeDDa; Copyright (c) 2023 dAxpeDDa | https://github.com/daxpedda/web-time |
| web_atoms | 0.3.0 | MIT OR Apache-2.0 | Copyright (c) 2014 The html5ever Project Developers | https://github.com/servo/html5ever |
| webkit2gtk | 3.1.0 | MIT | Copyright (c) 2016 Boucher, Antoni <bouanto@zoho.com>; Copyright (c) 2017-2021, The Gtk-rs Project Developers.; Copyright (c) 2021, Tauri Programme within The Commons Conservancy | https://github.com/tauri-apps/webkit2gtk-rs |
| webkit2gtk-sys | 3.1.0 | MIT | Copyright (c) 2016 Boucher, Antoni <bouanto@zoho.com> | https://github.com/tauri-apps/webkit2gtk-rs |
| webview2-com | 0.39.1 | MIT |  | https://github.com/wravery/webview2-rs |
| webview2-com-macros | 0.8.1 | MIT |  | https://github.com/wravery/webview2-rs |
| webview2-com-sys | 0.39.1 | MIT |  | https://github.com/wravery/webview2-rs |
| winapi | 0.3.9 | MIT/Apache-2.0 | Copyright (c) 2015-2018 The winapi-rs Developers | https://github.com/retep998/winapi-rs |
| winapi-i686-pc-windows-gnu | 0.4.0 | MIT/Apache-2.0 |  | https://github.com/retep998/winapi-rs |
| winapi-util | 0.1.11 | Unlicense OR MIT | Copyright (c) 2017 Andrew Gallant | https://github.com/BurntSushi/winapi-util |
| winapi-x86_64-pc-windows-gnu | 0.4.0 | MIT/Apache-2.0 |  | https://github.com/retep998/winapi-rs |
| window-vibrancy | 0.8.1 | Apache-2.0 OR MIT | Copyright (c) 2020-2022 Tauri Programme within The Commons Conservancy | https://github.com/tauri-apps/tauri-plugin-vibrancy |
| windows | 0.62.2 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-collections | 0.3.2 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-core | 0.62.2 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-future | 0.3.2 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-implement | 0.60.2 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-interface | 0.59.3 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-link | 0.101.0 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-link | 0.2.1 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-native-keyring-store | 1.1.0 | MIT OR Apache-2.0 | Copyright [2017] [keyring developers]; Copyright (c) 2016 keyring Developers | https://github.com/open-source-cooperative/windows-native-keyring-store.git |
| windows-numerics | 0.3.1 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-registry | 0.101.0 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-result | 0.101.0 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-result | 0.4.1 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-strings | 0.101.0 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-strings | 0.5.1 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-sys | 0.101.0 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-sys | 0.45.0 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-sys | 0.61.2 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-targets | 0.42.2 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-threading | 0.2.1 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows-version | 0.1.7 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows_aarch64_gnullvm | 0.42.2 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows_aarch64_msvc | 0.42.2 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows_i686_gnu | 0.42.2 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows_i686_msvc | 0.42.2 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows_x86_64_gnu | 0.42.2 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows_x86_64_gnullvm | 0.42.2 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| windows_x86_64_msvc | 0.42.2 | MIT OR Apache-2.0 | Copyright (c) Microsoft Corporation. | https://github.com/microsoft/windows-rs |
| winnow | 1.0.5 | MIT |  | https://github.com/winnow-rs/winnow |
| wit-bindgen | 0.57.1 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |  | https://github.com/bytecodealliance/wit-bindgen |
| writeable | 0.6.4 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| wry | 0.58.2 | Apache-2.0 OR MIT | Copyright (c) 2020-2023 Ngo Iok Ui & Tauri Programme within The Commons Conservancy | https://github.com/tauri-apps/wry |
| x11 | 2.21.0 | MIT |  | https://github.com/AltF02/x11-rs.git |
| x11-dl | 2.21.0 | MIT |  | https://github.com/AltF02/x11-rs.git |
| yoke | 0.8.4 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| yoke-derive | 0.8.4 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| zbus | 5.19.0 | MIT | Copyright (c) 2024 Zeeshan Ali Khan & zbus contributors | https://github.com/z-galaxy/zbus/ |
| zbus-secret-service-keyring-store | 1.0.1 | MIT OR Apache-2.0 | Copyright [2017] [keyring developers]; Copyright (c) 2016 keyring Developers | https://github.com/open-source-cooperative/zbus-secret-service-keyring-store.git |
| zbus_macros | 5.19.0 | MIT | Copyright (c) 2024 Zeeshan Ali Khan & zbus contributors | https://github.com/z-galaxy/zbus/ |
| zbus_names | 4.3.5 | MIT | Copyright (c) 2024 Zeeshan Ali Khan & zbus contributors | https://github.com/z-galaxy/zbus/ |
| zcheapstr | 1.4.0 | MIT | Copyright (c) 2026 Zeeshan Ali Khan & zcheapstr contributors | https://github.com/z-galaxy/zcheapstr/ |
| zerocopy | 0.8.66 | BSD-2-Clause OR Apache-2.0 OR MIT | Copyright 2023 The Fuchsia Authors; Copyright 2019 The Fuchsia Authors. | https://github.com/google/zerocopy |
| zerocopy-derive | 0.8.66 | BSD-2-Clause OR Apache-2.0 OR MIT | Copyright 2023 The Fuchsia Authors; Copyright 2019 The Fuchsia Authors. | https://github.com/google/zerocopy |
| zerofrom | 0.1.8 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| zerofrom-derive | 0.1.8 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| zeroize | 1.9.2 | Apache-2.0 OR MIT | Copyright (c) 2018-2026 The RustCrypto Project Developers | https://github.com/RustCrypto/utils |
| zerotrie | 0.2.5 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| zerovec | 0.11.9 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| zerovec-derive | 0.11.7 | Unicode-3.0 | COPYRIGHT AND PERMISSION NOTICE; Copyright © 2020-2024 Unicode, Inc. | https://github.com/unicode-org/icu4x |
| zlib-rs | 0.6.9 | Zlib |  | https://github.com/trifectatechfoundation/zlib-rs |
| zmij | 1.0.23 | MIT |  | https://github.com/dtolnay/zmij |
| zvariant | 5.15.1 | MIT | Copyright (c) 2024 Zeeshan Ali Khan & zbus contributors | https://github.com/z-galaxy/zbus/ |
| zvariant_derive | 5.15.1 | MIT | Copyright (c) 2024 Zeeshan Ali Khan & zbus contributors | https://github.com/z-galaxy/zbus/ |
| zvariant_utils | 4.2.0 | MIT |  | https://github.com/z-galaxy/zbus/ |
