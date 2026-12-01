# 0012 · A dedicated full-viewport surface editor where drawing creates the work phase

Status: Accepted · Date: 2026-11-29 · Decided by: owner · Source: [dedicated surface editor plan](../plan/editor-dedicated-view.md)

## Context

The surface editor lives inside the project page. The account bar, the sidenav, the breadcrumb and the mode tabs take space from the photo. Its canvas is a DOM photo with an SVG overlay inside a letterboxed viewport. Work phases are created in the estimate and linked to a `phase` mask through a scope dropdown, while `damage` masks feed condition reporting. The owner's view is that a conservator draws the areas first, and those areas are the work phases.

## Decision

- Editing a surface is a dedicated view. The app chrome animates out, the canvas fills the viewport, and glass panels float over it, keeping the opaque fallback and the reduced-transparency preference. A minimal Surface Top Bar switches the modes Image, Crop/Rectify, Measure, Brush/Eraser and Pen/Shape, and toggles the Layers and History panels.
- Two canvases share one camera: a render canvas for the image and committed masks, and a UI canvas for handles, frames, cursors and uncommitted drafts.
- Every non-master layer has a purpose. Treatment, the default, is a work phase and feeds the estimate per surface and layer. Condition documents damage and keeps the affected-area, category, checkpoint and report roles of today's `damage` layers.
- The one-shell decision from [ADR 0004](0004-one-editor-workspace.md) carries forward to `SurfaceEditor`. The app uses the real model and Storybook uses synthetic data. The dedicated view replaces the former `EditorWorkspace` shell.

## Consequences

- AGENTS.md allows translucent floating editor panels; fields stay opaque.
- Saved surfaces need migrations for the new preparation (per-axis skew and perspective, quarter turns, free quad), per-axis calibration and layer purpose. Existing estimate scope links must attach to the same layer, and issued snapshots must not change.
- Performance is gated by the `#50` perf profile with a 6× CPU throttle until physical iPad testing (#49).
- The surface overview links to the dedicated editor. It retains originals, measurements and navigation. The Image mode action opens detail preparation and manual or automatic alignment on the overview through `?align=`. This reuses the established matching UI and stores the result in the current surface journal.

## Alternatives considered

- Keep the editor inside the project page and enlarge its canvas: the chrome still costs space and the modes keep competing with page navigation.
- Make every layer billable: condition masks would become priced lines and inflate the affected area.
- Keep phases created in the estimate and linked by dropdown: two steps for one intent, and easy to leave unlinked.
