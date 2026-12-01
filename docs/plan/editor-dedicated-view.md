# Dedicated surface editor view

29 November 2026 · Status: dedicated editor cutover implemented, verification tracked below · Source: the owner's refactor brief of 2026-11-29 · Reviewed and red-teamed with Codex (read-only) · Decision: [ADR 0012](../adr/0012-dedicated-surface-editor.md)

Goal: working on a surface takes over the whole screen. The canvas fills the viewport, and glass panels float over it. One minimal top bar switches between Image, Crop/Rectify, Measure, Brush/Eraser and Pen/Shape, and toggles the Layers and History panels. Drawing a mask is what creates a work phase.

The follow-up in issue 170 puts Estimate, Reports and Outputs on the project page and in the active project's sidebar. It uses the editor's stable layer identity, committed quantities with provenance, and stale or unavailable measurement states.

## Baseline before the refactor

| Area          | Before the refactor                                                                                                                                                                                                                                                          | What the brief needs                                                                                     |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Mount         | `ProjectWorkspace` → `SurfaceWorkspace` → `SurfaceDrawing` → `EditorWorkspace`. The surface switches locally between Photo, Drawing and Checkpoint. The account bar stays mounted, and on a surface route the sidenav collapses to icons. `AppBar` also starts live updates. | A full-viewport view. The chrome animates out, and live updates move above it.                           |
| Canvas        | DOM photo plus `DrawingOverlay` (SVG) inside a letterboxed viewport                                                                                                                                                                                                          | A render canvas and a UI canvas, both viewport-sized, sharing one camera, with insets for obscured areas |
| Panels        | `.cr-glass` exists; the opaque preference and `prefers-reduced-transparency` apply. AGENTS.md: inspectors are opaque.                                                                                                                                                        | Glass panels; fields stay opaque. Needs an AGENTS.md amendment.                                          |
| Mapping image | The first `mapping` attachment is canonical, but several attachments can have that role                                                                                                                                                                                      | Exactly one mapping image, uploaded from an empty state                                                  |
| Crop/rectify  | `Preparation`: rectangular `crop`, `rotation`, `flip`, one `skew`, one horizontal `perspective`                                                                                                                                                                              | Per-axis skew and perspective, 90° turns, a free quad. Needs a new representation and a migration.       |
| Masks         | Stored in source pixels. A preparation change keeps them and advances `frame.revision`.                                                                                                                                                                                      | No change                                                                                                |
| Calibration   | Separate X/Y scales; both axes required, from two lines or two dimensions                                                                                                                                                                                                    | Each axis from its own line or dimension                                                                 |
| Layer kinds   | `damage` layers feed the affected-area union, categories, checkpoint coverage and the report. `phase` layers are linked from estimate rows through a scope dropdown.                                                                                                         | Layers are work phases (see the model below)                                                             |
| History       | Journal of 30 entries / 384 KiB. Checkpoints with compare and restore, no thumbnails.                                                                                                                                                                                        | Checkpoint list with thumbnails above a history list                                                     |

## Layer model: drawing creates the work phase

- Every non-master layer has a purpose. **Treatment** is the default, and every treatment layer is a work phase. **Condition** is documentation only (salt damage, cracks, losses).
- Treatment layers feed the estimate: one quantity per surface, keyed by surface, source and stable layer id. Overlapping treatments are each billed on their own area.
- Condition layers keep today's damage role: affected-area union, categories, checkpoint coverage and difference, and the report.
- Adding a layer offers the project's existing work phases (for example "Cleaning", already used on wall 1) or a new one. Layers that share a project phase roll up into one estimate line across surfaces. A shared name alone never merges lines.
- Folders group layers and show the clipped union of their descendants as a subtotal, per purpose.
- Rename updates the default label and recolor updates the presentation. Delete retires the estimate line but keeps its pricing for undo. Issued estimate snapshots never change.
- Migration: `damage` becomes condition and `phase` becomes treatment. Ids, ancestry, styles and checkpoint references are kept. Existing estimate scope links attach to the exact layer. Manual and historical scopes become legacy lines, and missing or ambiguous links are flagged for review. Running it twice changes nothing.

### Model storage (#156)

- Saved masks and drawing rows keep `kind` for the existing editor. Legacy rows derive their purpose from that field. Migrated rows store `purpose` explicitly, and treatment rows also store a `workPhase` id. The default creation option maps to treatment. Master and folder rows are structural.
- `Project.workPhases` stores the id, name and optional versioned preset reference in the encrypted project document. Legacy treatment layers get deterministic phase ids from the surface, source and stable layer key. Explicit ids let layers share a record. Records survive layer removal for undo and checkpoints. Project reads migrate in memory and the next project save persists the migration.
- Journal opening recognizes the original assessment hash and migrates undo and redo layer data. When a project save changes an assessment only by adding layer metadata, its accompanying journal head is updated in the same save.
- Draft quantity lines are a read-time projection of committed surfaces and the separate saved estimate draft. A source-qualified scope resolves to the exact layer. A source-less scope resolves only when one layer matches within the surface. Manual and checkpoint scopes keep their original pricing in legacy lines. If several old prices map to one phase, the first active price supplies the new line and the others stay archived for review. The next explicit estimate save persists the migrated draft. Existing issued snapshots keep their original inputs and results.
- Object selection limits which contributions are included. A shared line that spans multiple selected objects has one price at project level. Removal of the last layer retires the line and restoring a layer brings back its saved pricing.

## Cross-cutting rules

- **Rendering** (gated by the 6× CPU throttle profile until #49): DPR ≤ 2, ≤ 32 MiB of combined canvas backing store, DPR 1 fallback. The UI canvas redraws for transient marks; the render canvas redraws only when its inputs change. The menu scrim is a plain dimmer plus one bounded backdrop blur. Chrome transitions use transform and opacity only, with a reduced-motion variant. Panels turn opaque when blur is unsupported, over budget, or the opaque preference is set.
- **Gestures:** Pencil draws, and touches during a Pencil stroke are ignored. Fingers pan and pinch unless finger drawing is on; then a second finger cancels the provisional stroke and starts a pinch. In Crop, pan and pinch move the image under the fixed frame, and handle drags change the frame. `pointercancel` and lost capture clear the interaction. Delete acts only on a focused canvas selection. The inline line-length field is DOM, positioned through the camera and kept visible above the on-screen keyboard. `touch-action: none` applies only to the canvas.
- **Layer moves:** Drag the handle with a pointer or hold a row on touch. Rows permit vertical scrolling before a drag starts. Hovering over a closed folder previews its contents. A drop or a keyboard Move action saves a single undo step, and the master stays fixed. [The layer move browser spec](../../tests-platform/surface-editor-layers-move.browser.ts) covers both iPad viewport sizes and captures screenshots. It uses Chromium touch emulation.
- **History:** each applied action (frame, scale line, brush batch, path) is one transaction, with labels as in the reference image. One chronological undo across modes, with draft undo first. Undoing a frame restores or invalidates calibration with it. Crop and brush drafts autosave separately from committed history. Commits are fenced by project and journal revision, and a conflicting draft is kept for review. Checkpoint thumbnails are generated lazily, and any cached copy is encrypted like the project.
- **Accessibility:** 44 px targets. In portrait (834 px) the top bar holds about 11 controls (menu, 5 modes, layers, history, undo, redo, save state), which fits. Crop actions live in their own contextual bar. Modeless panels sit in tab order; the drawer traps focus, closes on Escape and returns focus. Canvas edits keep DOM or number equivalents, and `surface.draw.*` parity also checks keyboard reachability. Glass contrast is checked over light, dark and busy photos in both themes. EN and HU ship together.

## Preparation geometry

Preparation v2 stores rectangle bounds or a convex quad in source pixels. Quad points are ordered TL, TR, BR, BL in the original photo. The transform is centered on the source crop's bounding box. Flip is horizontal, quarter turns and fine rotation are counterclockwise, X skew precedes Y skew, and perspective follows both. A rectangle clips to its projected source boundary. Free quad crop rectifies the projected corners to an output rectangle at (0, 0), with width and height equal to the arithmetic mean of the corresponding opposite edge lengths in prepared pixels. The corner correspondence follows flip and quarter turns so they retain their orientation after rectification.

Quad validation rejects crossed, concave, degenerate and near-singular geometry. Measurements clip masks to the quad in source pixels before projecting them. Checkpoint overlays and raw masks use source pixels. Migrated frames preserve the legacy camera projection and revision references. Stored assessments keep their original shape until an assessment edit, so existing journal hashes continue to match. Restoring checkpoints and replaying journal history migrate the applied frames.

## Slices

Each slice is a GitHub issue in the milestone "Dedicated surface editor" (#154–#169; the estimate and navigation follow-up is #170), with stories, tests and screenshots of both orientations. Slice 9 removes the old Photo, Drawing and Checkpoint paths.

1. **Decisions.** Record the owner's answers here. Add an ADR for the full-viewport view, the two canvases and the layer purpose model. Amend AGENTS.md: floating editor panels may be glass, and fields stay opaque.
2. **Model foundations, no UI** (three parallel worktrees). (a) Preparation v2 with legacy round-trip, quad validation, and parity for clipping, alignment, measurement, reports and checkpoint restore. (b) Layer purpose, project work-phase identity and the estimate-link migration (estimate UI unchanged). (c) Per-axis calibration.
3. **Rendering spike.** Two canvases, one camera and a glass panel over a 4K/8K image. Add a 6× CPU throttle to the `#50` perf profile and measure the budget at both iPad sizes. Physical iPad checks stay with #49.
4. **Vertical slice on the real route.** Open a legacy fixture: the chrome animates out and the top bar comes in. Apply a quad, draw a treatment over a condition mask, reload, undo, and confirm the quantity and report match. Includes the drawer and the exclusive right-panel host.
5. **Image and Crop/Rectify UI.**
6. **Measure UI.**
7. **Brush/Eraser, then Pen/Shape** (Line is an open stroke with a width; single handles need a model extension).
8. **Panels:** Layers (rows, purpose, project phase picker, master rules), drag and drop, Fill/Pattern/Outline, History.
9. **Reference images and cutover.** Gate: save and reopen of old projects, undo, checkpoint restore, report and export parity, then remove the old paths.

### Cutover

The surface overview keeps its originals, measurements, and project navigation. **Open editor** leads to the dedicated view for Image, Crop/Rectify, Measure, Brush/Eraser, Pen/Shape, Layers and History. Image mode can show an attached image on the canvas. Mapping-role detail images with a current alignment can author geometry in canonical coordinates. Image mode and the originals list link to the existing detail alignment flow on the overview. The flow keeps its preparation, side-by-side guide preview, manual pairs, automatic matching and journal save.

The checkpoint preview keeps the comparison maps and measured changes. Saved personal pattern versions remain available in layer properties and their authoring controls remain in the library. Browser evidence covers legacy assessments, draft and recovery behavior, chronological undo, checkpoint restoration and registered keyboard routes. Report and export parity uses the existing measured, export and recipient-report fixtures. Physical-device checks remain in their own milestone.

## Owner decisions (2026-11-29)

The owner accepted the layer purpose model, the glass amendment and the defaults below, with two additions.

- **Top bar:** `[Menu] [Undo] [Redo] | [Image] [Crop/Rectify] [Measure] ··· [Brush/Eraser] [Pen/Shape] | [Layers] [History] [save state]`. Undo and redo are dedicated buttons on the left. Their names describe the step ("Undo · Brush stroke · Layer 1").
- **Undo inside a draft:** while a brush batch or path is not yet applied, undo and redo step through the draft first (each stroke, point or handle edit), then through committed history. Two-finger tap undoes and three-finger tap redoes at both levels, as do Ctrl/⌘+Z and Shift+Ctrl/⌘+Z.
- **Performance gate until #49:** Chromium with a 6× CPU throttle (CDP `Emulation.setCPUThrottlingRate`) in the `#50` perf profile at 1194 × 834 and 834 × 1194. Physical iPad, Safari and Pencil checks stay with #49 after the refactor.
- **Exit and navigation:** the left menu holds Back to the object and a surface picker. Leaving with an unapplied crop or path asks Apply, Discard or Stay. Brush drafts stay recoverable on their surface.
- **Save state:** separate draft, saved locally and synced states at the right end of the top bar.
- **Zoom:** pinch, wheel and keys as today, plus a small floating zoom/fit control at the bottom right.
- **Portrait:** the right panel becomes a bottom sheet over the canvas. The crop adjustment panel shares that area.
- **Left menu:** navigation, surface picker, surface settings (including commit mode) and help.
- **Gating:** Crop, Measure, Brush and Pen are disabled until a mapping image exists. Drawing works before Measure, and areas show "—" until then.
- **Replacing or deleting the mapping image:** show which masks, drafts and checkpoints are affected and confirm. Geometry is never transferred.
- **Free mode and perspective:** in Free mode the perspective sliders are disabled until reset. Transform order: flip, quarter turns, rotation, skew, perspective, crop.
- **Measure lines:** one horizontal and one vertical line can coexist. A new line replaces the old line of the same direction. Each axis comes from its line or a typed size; a single axis derives the other from the rectified aspect ratio. Changing the unit converts the values.
- **Brush settings:** pressure, smoothing, strength, cursor outline and finger drawing sit behind a settings button in the brush top bar.
- **Line tool:** an open stroke with a width.
- **Applied shapes stay editable** by selecting them in Pen/Shape mode.
- **History rows are read-only.** A checkpoint row opens preview and compare. Its ⋯ menu offers Restore (confirmed, with a snapshot first), Rename and Delete.
- **Reference image mapping** reuses today's manual and automatic alignment inside the new frame. A redesign is later work.
- **Keyboard:** B brush, E eraser, P pen, Enter applies, Esc discards, Delete removes the selection. All canvas edits have DOM or number equivalents, and layers have a Move menu.
- **Reduced motion:** chrome, blur, flip and rotate animations become short fades.

## Rendering spike results (#158, 30 November 2026)

Spec: `tests-platform/editor-perf.browser.ts` in the `#50` perf profile (`npm run test:perf`, results in `perf-results/editor.json`). It opens the dedicated editor at device pixel ratio 2 over a synthetic 4K (3840 × 2160) and 8K (8192 × 4096) mapping image, opens the glass History panel over the canvas, throttles the CPU 6× (CDP `Emulation.setCPUThrottlingRate`), and records the `requestAnimationFrame` interval during a 90-point brush stroke and six two-finger pinches (CDP touch events). Windows 11, i7-12800H, Chrome 158, Vite dev server.

| Image | Viewport   | Idle p95 | Stroke p95 | Pinch p95 | Commit after stroke |
| ----- | ---------- | -------- | ---------- | --------- | ------------------- |
| 4K    | 1194 × 834 | 18.4 ms  | 53.4 ms    | 89.5 ms   | 685 ms              |
| 4K    | 834 × 1194 | 18.3 ms  | 52.6 ms    | 88.5 ms   | 644 ms              |
| 8K    | 1194 × 834 | 18.3 ms  | 53.1 ms    | 89.0 ms   | 438 ms              |
| 8K    | 834 × 1194 | 18.7 ms  | 71.1 ms    | 106 ms    | 414 ms              |

**The 20 ms gate is not met.** Before the fixes below, the same run measured 88 ms (stroke) and 107 ms (pinch) at 4K landscape. Follow-up: #171.

What the spike established:

- **Budget held:** both canvases together use 30.4 MiB at DPR 2 in both orientations (cap 32 MiB). The working image proxy is at most 1536 px wide, so 4K and 8K cost the same.
- **Not the cost:** glass. With the panel opaque, and with DPR 1, the numbers did not change. An opaque or DPR 1 fallback would not help, so neither is switched on automatically.
- **The cost is main-thread work per frame.** A control page that clears and redraws a full DPR 2 canvas on every pointer event stays at 18 ms under the same throttle; one DOM text change per frame raises its pinch p95 to 36 ms. Chrome's own commit, paint and compositor work is about 20 ms a frame under the throttle once anything in the DOM changes, and the editor's JavaScript (pointer handling, camera, both canvas paints) adds about 22 ms.
- **Fixed in the spike:** the live brush preview strokes the centre line with round joins instead of filling a disk and strip per sample (about 35 ms a frame); token colours are read once per theme instead of by `getComputedStyle` every frame; the zoom readout updates at most every 200 ms with one cached `Intl.NumberFormat` (it changed text and `aria-label` 240 times in a pinch); the pointer handler caches the canvas origin instead of forcing a layout on every move.
- **Measurement traps:** reading the render canvas with `getImageData` moves it off the GPU and made every frame cost about 0.9 s, so the spec reads a 1 px copy. A sampling CPU profile (`Profiler.start`) weakens the CPU throttle and made frames look like 18 ms; the spec's `EDITOR_PERF_TRACE` knob writes timeline traces instead.
- **Remaining:** the stroke commit stalls frames for 260–370 ms (polygon union and journal write), and the vault and sync loops run IndexedDB work during gestures.

Fallback until #171 lands: none is switched on, because opaque panels and DPR 1 were measured and do not help. The candidates in #171 are compositor-only transforms of the last rendered frame during pan and pinch (repaint when the gesture settles), rendering both canvases from a worker through `OffscreenCanvas`, and deferring background vault work while a gesture is active. Physical iPad numbers (#49) decide whether the 6× desktop gate is too strict: a current iPad is faster than a 6×-throttled i7.

### Rendering follow-up (issue 171, 30 November 2026)

The follow-up uses the issue 158 setup with Chrome 158.0.8127.37 on Windows 11, synthetic images, mocked sign-in, and local IndexedDB saves. Each image and viewport starts with a fresh project and journal. The save timing now starts before pointer release and ends one frame after Undo is enabled, which captures stalls missed by the earlier timing window.

| 4K, 1194 × 834                                                     | Idle p95 (ms) | Stroke p95 (ms) | Pinch p95 (ms) | Release to saved (ms) | Worst release frame (ms) |
| ------------------------------------------------------------------ | ------------: | --------------: | -------------: | --------------------: | -----------------------: |
| Baseline, corrected release window                                 |          18.3 |           108.2 |          144.2 |                  3354 |                   2321.8 |
| Compositor pan and pinch                                           |          18.3 |            72.1 |          160.8 |                  3552 |                   2359.5 |
| Plus background vault and sync deferral                            |          35.1 |            89.4 |          143.8 |                  3993 |                   2446.2 |
| Direct transfer to a single OffscreenCanvas worker, prototype      |          18.3 |            52.1 |          177.7 |                  3439 |                   2125.0 |
| Native canvases with coalesced brush updates and less pointer work |          18.5 |            53.6 |          142.8 |                  1770 |                    837.1 |
| Plus a worker for commit geometry, prototype                       |          18.6 |            54.1 |          143.3 |                  2191 |                    517.4 |

- **Compositor navigation.** Pan and pinch transform both last-painted layers together, with an exact repaint when the gesture ends and bounded refreshes when it reveals clipped photo pixels. Crop, Measure, and Pen keep exact paints for screen-space controls. The diagnostic traces show 180 versus 63 pinch paints per canvas. Pinch layout time fell from 831.1 to 459.8 ms in the untraced runs while pinch frame p95 rose from 144.2 to 160.8 ms.
- **Background deferral.** Scheduled vault retries and sync-status polling wait during pointer gestures. Foreground saves can finish. The 35.1 ms idle control confounds the measured effect of deferral on gesture p95.
- **Pointer batching.** Brush cursor and preview updates share a batch, unchanged samples skip copying, and pinch uses the moved and stationary touch directly. With native canvases and 18.5 ms idle, stroke p95 was 53.6 ms and pinch p95 was 142.8 ms.
- **OffscreenCanvas prototype.** A single worker painted both transferred canvases. Stroke p95 was 52.1 ms and pinch p95 rose to 177.7 ms. Transfer also removed the HTML canvas 2D context reads used by the visual regression suite. Production retains native canvases.
- **Geometry worker prototype.** A worker created for the stroke ran the polygon union before the normal journal save. The worst release frame fell by 319.7 ms and total time to save increased by 421 ms versus the native pointer pass. The worker stayed experimental.

Three isolated matrices completed. The table uses the first measurement for each case whose idle frame p95 matched the roughly 18 ms issue 158 control. The first run supplied both 4K rows and 8K portrait. The second supplied 8K landscape. Each case used 30.4 MiB across both canvas backing stores at DPR 2.

| Image | Viewport   | Idle p95 (ms) | Stroke p95 (ms) | Pinch p95 (ms) | Release to saved (ms) | Worst release frame (ms) | 20 ms gate |
| ----- | ---------- | ------------: | --------------: | -------------: | --------------------: | -----------------------: | ---------- |
| 4K    | 1194 × 834 |          18.4 |            71.0 |          143.5 |                  4256 |                   2925.1 | Miss       |
| 4K    | 834 × 1194 |          18.2 |            53.5 |          143.0 |                  2806 |                   1924.0 | Miss       |
| 8K    | 1194 × 834 |          18.5 |            53.0 |          142.9 |                  2927 |                   1585.6 | Miss       |
| 8K    | 834 × 1194 |          18.5 |            36.2 |          150.6 |                  3738 |                   2664.6 | Miss       |

**All four cases missed the 20 ms gate.** Issue 158 measured about 53–71 ms for stroke and 88–106 ms for pinch with the same idle control. Stroke timing varied between repeats and pinch was slower in every case than in issue 158. The fresh issue 171 baseline already measured 144.2 ms for pinch. The traces show that pointer dispatch and browser style, paint, and compositor work still consume time across the gesture despite fewer canvas paints. Stroke release still combines polygon union with journal validation and writes.

### Rendering follow-up 2 (issue 171, 1 December 2026)

The issue 158 harness ran on Windows 11 with Chrome 158.0.8127.37, an Intel Core i7-12800H, 6× CPU throttling, DPR 2, and the glass History panel open. The baseline uses the first 8K results and a repeat of the 4K cases whose initial idle p95 was 33.4 ms. Idle p95 around 17 ms calibrated the untraced comparisons. Both canvases used 30.4 MiB of backing store in each orientation.

| Image | Viewport   | Idle p95 (ms) | Stroke p95 (ms) | Pinch p95 (ms) | Release to saved (ms) | Worst release frame (ms) |
| ----- | ---------- | ------------: | --------------: | -------------: | --------------------: | -----------------------: |
| 4K    | 1194 × 834 |   16.8 → 16.8 |     66.6 → 66.6 |  166.7 → 116.8 |           3874 → 3952 |          2451.8 → 2518.4 |
| 4K    | 834 × 1194 |   16.8 → 16.9 |     83.4 → 66.7 |  150.1 → 133.3 |           3498 → 2372 |          2151.7 → 1234.3 |
| 8K    | 1194 × 834 |   16.9 → 16.9 |     66.7 → 83.2 |  166.5 → 100.2 |           1597 → 5408 |           734.0 → 2851.9 |
| 8K    | 834 × 1194 |   16.9 → 16.9 |     50.2 → 66.6 |  150.3 → 100.2 |           3200 → 4293 |          2134.8 → 2735.3 |

Each cell compares baseline → after. Three post-change cases were rerun because idle p95 in the full matrix reached 33.3–33.5 ms. **All four cases still miss the 20 ms gate.** Pinch improved by 16.8–66.3 ms. Stroke and save timings varied across runs. Physical iPad qualification in issue 49 is still open.

Touch navigation now queues raw pointer moves, processes the samples in order once per animation frame and applies the camera transform in the same frame. Flushing before a finger is added or released preserves the anchor, bounds clamping and the final move. Crop, Measure, and Pen continue to update their screen-space controls in the pointer path.

The baseline pinch trace recorded 360 pointer moves with 12,127 ms of inclusive dispatch time (29.8 ms median). It showed 224 inline transform invalidations, 230 paint artifact compositor updates, 52 exact image paints, and 50 layouts tied to zoom readout updates. The document and Zoom control accounted for the pinch paint events. History and the rail recorded zero. The trace after batching still recorded 360 pointer moves. Inclusive dispatch time fell to 2,012 ms (4.3 ms median), with 180 batched callbacks, 229 paint artifact compositor updates and 49 layouts. Both trace runs had elevated idle p95 (100.0 and 50.1 ms). The gate uses the untraced runs.

The diagnostics below ran at 4K landscape.

| Experiment                                                     | Idle p95 (ms) | Stroke p95 (ms) | Pinch p95 (ms) |
| -------------------------------------------------------------- | ------------: | --------------: | -------------: |
| Touch batching, first and repeat                               |     33.3–33.4 |       66.7–66.8 |    100.1–100.3 |
| Zoom readout updated at release                                |          33.3 |            66.6 |          100.2 |
| Live stroke batching                                           |          16.9 |            66.8 |          116.8 |
| Canvas paint containment                                       |          16.8 |            66.8 |          116.9 |
| Live stroke paints and pinch transforms disabled               |          16.8 |            50.1 |           83.4 |
| Blank pointer-capture surface with the same input and recorder |          16.8 |            16.8 |           16.8 |

Zoom readout deferral, live stroke batching, and paint containment produced no repeatable p95 improvement and were reverted. The disabled-rendering probe isolates the remaining editor work while the blank control shows that the input and recorder can stay within budget. The baseline release trace ran for 1,868.5 ms inside the inclusive pointerup dispatch slice, before the later IndexedDB callbacks. An offline grouped-union probe reduced a dense spiral from 53.8 to 10.4 ms at 4K and from 90.2 to 12.8 ms at 8K. It changed boundary coordinates in several samples and the 8K sine path stayed at about 8 ms. The existing polygon union and journal path remain in production.
