# Attributions & Acknowledgments

Reviewed on 2026-12-21. This document records the X (Twitter) posts and open-source repositories consulted while designing the `VFXI2VCraft` authoring workflow, Three.js WebGL 2 runtime contracts, Studio viewer, and repository documentation.

All runtime code, procedural effects, verification harnesses, tests, and documentation in `VFXI2VCraft` were newly authored for this project. No source files or media assets from external repositories are copied into `VFXI2VCraft`. Referenced posts and repositories retain their own copyrights and licenses, and attribution here does not imply endorsement by any upstream author.

## X (Twitter) posts

Thank you to the creators below for sharing their real-time VFX workflows and browser VFX studio ideas publicly.

| Author & post | What informed `VFXI2VCraft` |
| --- | --- |
| **Kevin Ngo** ([@kevin_t_ngo](https://x.com/kevin_t_ngo)) — [post `2133664950212342063`](https://x.com/kevin_t_ngo/status/2133664950212342063) | Three-stage VFX production loop: image keyframes → rapid multi-take image-to-video motion iteration → recreating real-time, game-ready GLSL shaders against the video reference |
| **SunneV** ([@_SunneV_](https://x.com/_SunneV_)) — [post `2134096327571042772`](https://x.com/_SunneV_/status/2134096327571042772) | Browser-based Three.js VFX studio concept, interactive combat reaction testing (block/guard, barrier shatter, evade, hit), multi-angle camera inspection, and procedural Three.js VFX direction |

SunneV's post also credits two duel inspiration clips by [@Yandii01](https://x.com/Yandii01/status/2133815234880213404) and [@HoshiiiNooooo](https://x.com/HoshiiiNooooo/status/2134020667087667472), noted here for complete lineage.

## Open-source VFX & graphics repositories

Thank you to the maintainers and contributors of the repositories below for publishing their work openly.

| Repository & reviewed revision | What informed `VFXI2VCraft` | License at reviewed revision |
| --- | --- | --- |
| [SunneV/Eteru-ThreeJS-VFX](https://github.com/SunneV/Eteru-ThreeJS-VFX/tree/1dcf79ba8dc6c4e50c71b2e4006a5e7cd61172bc) | Procedural Three.js WebGL 2 VFX studio ideas, deterministic seeded playback, combat reaction states, and volumetric/crater presentation concepts | Apache-2.0 |
| [888wing/pixel-vfx-codex](https://github.com/888wing/pixel-vfx-codex/tree/7636ee640563ecdb018e3afb6e8a92f260e4f4bc) | Honest hitbox/telegraph contracts, crowd scale-ladder stress testing (up to 128 victims in `VFXI2VCraft`), multi-camera inspection, and engine-agnostic VFX authoring guidance | MIT |
| [wass08/wawa-vfx](https://github.com/wass08/wawa-vfx/tree/b280ce85c02edc13b833aa7247abb45e3d9ef836) | Lightweight host-integrated Three.js VFX runtime ergonomics | MIT |
| [mustache-dev/Three-VFX](https://github.com/mustache-dev/Three-VFX/tree/c5533097adbccf22b4701f2f2527fb2fec951bd1) | Instanced particle batching and preallocated buffer reuse patterns in Three.js | MIT |
| [verekia/tslfx](https://github.com/verekia/tslfx/tree/f8d6785945954c8f012d7fa4431c61e3d8d990bd) | Procedural SDF and shader utility design conventions for Three.js VFX | MIT |
| [jarl-opensource/drakkar-vfx](https://github.com/jarl-opensource/drakkar-vfx/tree/abb04ddbf3f39ef7303402a5914c90b80656feef) | Layer-isolation and timeline inspection workflow ideas for 3D VFX editors | Apache-2.0 |
| [mrdoob/three.js](https://github.com/mrdoob/three.js/tree/050286de156c9fefaa89d3cc578ec6f81af8d22c) | Peer WebGL 2 3D rendering library (`three ^0.182.0`) used by the runtime and Studio | MIT |

## Documentation & license provenance

| Repository & reviewed revision | What informed `VFXI2VCraft` | License at reviewed revision |
| --- | --- | --- |
| [Burntgogi/ai-slop-thresher](https://github.com/Burntgogi/ai-slop-thresher/tree/1eb2cdf9b6113f16f59e1f03f339776817e89c97) | Front-page README layout, banner and contact-sheet placement, Shields.io badge styling, bilingual English/Korean structure, honest validation-scope section, and attribution ledger format | SE-PL-P-1.2 |
| [Burntgogi/Serio-Public-License](https://github.com/Burntgogi/Serio-Public-License/tree/e3c748dd94d6a0e1394168d1069230b990d0504d) | `Serio Public License — Permissive 1.2` (`SE-PL-P-1.2`) license text, unofficial Korean translation, and adoption notices | See `NOTICE.md` |

The header badges are rendered via [Shields.io](https://shields.io/badges/static-badge). As recorded in [NOTICE.md](NOTICE.md), the `Serio Public License` text itself adapts exclusion, reservation-of-rights, downstream protection, and cure clauses from [the-shop/mitnc](https://github.com/the-shop/mitnc) by **The Shop**, alongside grant and notice language adapted from Apache License 2.0. Thank you to **The Shop** and all upstream authors for making their texts and tools available.

## License boundary note

`VFXI2VCraft` itself is distributed under the **Serio Public License — Permissive 1.2** ([licenses/Permissive-1.2.md](licenses/Permissive-1.2.md), reproduced in [LICENSE](LICENSE)). The licenses listed in the tables above describe the terms of each referenced upstream repository and do not grant an alternative license for `VFXI2VCraft`.
