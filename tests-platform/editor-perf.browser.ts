import { expect, test, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { editorWithImage, pinch, signedIn } from './perf/editor-fixture';
import { syntheticJpeg } from './perf/fixtures';
import { installFrameRecorder, runPhase, startMetrics, type Phase } from './perf/measure';

/**
 * Rendering spike for the dedicated surface editor (issue 158). Opens the full-viewport editor over a
 * synthetic 4K and 8K mapping image at both iPad sizes and device pixel ratio 2, opens the glass
 * History panel over the canvas, and records the frame interval during a brush stroke and a
 * two-finger pinch with the CPU throttled 6x (CDP `Emulation.setCPUThrottlingRate`). The gate
 * until a physical iPad is measured (issue 49) is p95 <= 20 ms. Report-only, like the issue 50 profile:
 * it asserts that the flow worked and writes perf-results/editor.json.
 */
test.skip(({ browserName }) => browserName !== 'chromium', 'Profiling uses CDP (Chromium only)');
// Diagnosis knobs (defaults are the gate): EDITOR_PERF_THROTTLE, EDITOR_PERF_DPR,
// EDITOR_PERF_IMAGES=4K,8K, EDITOR_PERF_VIEWPORTS=landscape,portrait, EDITOR_PERF_GLASS=opaque,
// EDITOR_PERF_TRACE (below).
const env = process.env;
const pick = <T extends { name: string }>(all: readonly T[], list?: string) =>
  list ? all.filter(({ name }) => list.split(',').includes(name)) : all;
test.use({ deviceScaleFactor: Number(env.EDITOR_PERF_DPR ?? 2), hasTouch: true });

const throttle = Number(env.EDITOR_PERF_THROTTLE ?? 6);
const opaque = env.EDITOR_PERF_GLASS === 'opaque';
const images = pick(
  [
    { name: '4K', width: 3840, height: 2160 },
    { name: '8K', width: 8192, height: 4096 },
  ] as const,
  env.EDITOR_PERF_IMAGES,
);
const viewports = pick(
  [
    { name: 'landscape', width: 1194, height: 834 },
    { name: 'portrait', width: 834, height: 1194 },
  ] as const,
  env.EDITOR_PERF_VIEWPORTS,
);

type Run = {
  image: string;
  viewport: string;
  dpr: number;
  backingStoreMiB: number;
  glass: string;
  zoomAfterPinch: number;
  idle: Phase;
  stroke: Phase;
  commit: Phase;
  pinch: Phase;
};

const control = (page: Page, id: string) => page.locator(`[data-control-id="${id}"]`);

async function measureEditor(page: Page, image: (typeof images)[number], path: string) {
  await page.goto(path);
  const input = page.locator('.cr-surface-input');
  await expect(input)
    .toBeVisible({ timeout: 30_000 })
    .catch(async (error: unknown) => {
      throw new Error(`${String(error)}
Page: ${await page.locator('body').innerText()}`);
    });
  const painted = () =>
    // Read a 1 px copy: reading the render canvas itself makes Chromium move it off the GPU.
    page.locator('.cr-surface-render').evaluate((canvas: HTMLCanvasElement) => {
      const probe = new OffscreenCanvas(1, 1).getContext('2d')!;
      probe.drawImage(canvas, canvas.width / 2, canvas.height / 2, 1, 1, 0, 0, 1, 1);
      return probe.getImageData(0, 0, 1, 1).data[3]! > 0;
    });
  await expect.poll(painted, { timeout: 60_000 }).toBe(true);

  if (opaque) await page.evaluate(() => (document.body.dataset.transparency = 'opaque'));
  // The glass panel covers part of the image during both gestures.
  await control(page, 'surface.editor.panel.history').click();
  const panel = page.locator('.surface-editor-panel');
  await expect(panel).toBeVisible();
  const glass = await panel.evaluate((node) => getComputedStyle(node).backdropFilter);
  const backing = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLCanvasElement>('.cr-surface-canvas canvas')].reduce(
      (sum, canvas) => sum + canvas.width * canvas.height * 4,
      0,
    ),
  );
  const dpr = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.cr-surface-render')!;
    return canvas.width / canvas.getBoundingClientRect().width;
  });

  const cdp = await startMetrics(page);
  await installFrameRecorder(page);
  const undo = control(page, 'surface.draw.history.undo');
  await expect(undo).toBeDisabled();
  const { width, height } = page.viewportSize()!;
  // Above the portrait bottom sheet and left of the landscape side panel.
  const box = { x: width * 0.15, y: height * 0.25, w: width * 0.4, h: height * 0.25 };

  // EDITOR_PERF_TRACE=<prefix> writes a timeline trace per phase (<prefix>.<phase>.json). A sampling
  // CPU profile is not used: it weakens the CPU throttle and makes frames look fast.
  const phase = (name: string, action: () => Promise<void>) =>
    runPhase(
      page,
      cdp,
      async () => {
        const prefix = env.EDITOR_PERF_TRACE;
        const events: unknown[] = [];
        const collect = ({ value }: { value: unknown[] }) => events.push(...value);
        if (prefix) {
          cdp.on('Tracing.dataCollected', collect);
          await cdp.send('Tracing.start', {
            categories: 'devtools.timeline,disabled-by-default-devtools.timeline,blink,cc',
            transferMode: 'ReportEvents',
          });
        }
        await action();
        if (prefix) {
          const done = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
          await cdp.send('Tracing.end');
          await done;
          cdp.off('Tracing.dataCollected', collect);
          await writeFile(`${prefix}.${name}.json`, JSON.stringify(events));
        }
      },
      true,
    );
  const zoomText = () => control(page, 'surface.draw.view.fit').textContent();

  await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  try {
    // Calibration: the frame interval with the editor open and no input, under the same throttle.
    const idle = await phase('idle', () => page.waitForTimeout(3000));
    const stroke = await phase('stroke', async () => {
      await page.mouse.move(box.x, box.y + box.h / 2);
      await page.mouse.down();
      for (let step = 1; step <= 90; step++)
        await page.mouse.move(
          box.x + (box.w * step) / 90,
          box.y + box.h / 2 + Math.sin(step / 6) * (box.h / 2),
        );
    });
    // Include pointer release and an animation frame after the save so a synchronous stall
    // between pointerup and the first post-save frame is captured.
    const commit = await phase('commit', async () => {
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await page.mouse.up();
      await expect(undo).toBeEnabled({ timeout: 60_000 });
      await page.evaluate(() => new Promise(requestAnimationFrame));
    });
    const before = await zoomText();
    const pinchPhase = await phase('pinch', async () => {
      const center = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
      for (let round = 0; round < 3; round++) {
        await pinch(page, center, 80, 320, 30);
        await pinch(page, center, 320, 120, 30);
      }
    });
    await expect.poll(zoomText).not.toBe(before);
    const after = await zoomText();
    return {
      image: image.name,
      viewport: `${width}x${height}`,
      dpr: Number(dpr.toFixed(2)),
      backingStoreMiB: Number((backing / 1024 ** 2).toFixed(1)),
      glass,
      zoomAfterPinch: Number(after?.replace(/\D/g, '')),
      idle,
      stroke,
      commit,
      pinch: pinchPhase,
    } satisfies Run;
  } finally {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await cdp.detach();
  }
}

test('surface editor stroke and pinch under a 6x CPU throttle', async ({ page }) => {
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await signedIn(page);
  await page.goto('/projects');
  const runs: Run[] = [];
  for (const image of images) {
    await page.setViewportSize(viewports[0]!);
    await page.goto('/projects');
    const jpeg = await syntheticJpeg(page, image);
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      // Start each orientation with an empty journal and no committed brush masks.
      const path = await editorWithImage(page, jpeg);
      runs.push(await measureEditor(page, image, path));
    }
  }
  expect(errors).toEqual([]);

  const summary = runs.map((run) => ({
    image: run.image,
    viewport: run.viewport,
    dpr: run.dpr,
    backingStoreMiB: run.backingStoreMiB,
    glass: run.glass,
    idleP95Ms: run.idle.frames!.p95Ms,
    strokeP95Ms: run.stroke.frames!.p95Ms,
    strokeMaxMs: run.stroke.frames!.maxMs,
    commitMs: run.commit.durationMs,
    commitMaxFrameMs: run.commit.frames!.maxMs,
    pinchP95Ms: run.pinch.frames!.p95Ms,
    pinchMaxMs: run.pinch.frames!.maxMs,
    slowFrames: run.stroke.frames!.slowFrames + run.pinch.frames!.slowFrames,
    pass: run.stroke.frames!.p95Ms <= 20 && run.pinch.frames!.p95Ms <= 20,
  }));
  const result = {
    schema: 1,
    recordedAt: new Date().toISOString(),
    environment: {
      chromium: page.context().browser()!.version(),
      platform: `${os.platform()} ${os.arch()}`,
      cpuModel: os.cpus()[0]?.model ?? '',
      ci: Boolean(process.env.CI),
      server: 'vite dev (unbundled)',
      cpuThrottle: throttle,
    },
    budget: { frameP95Ms: 20 },
    summary,
    runs,
  };
  await mkdir('perf-results', { recursive: true });
  await writeFile('perf-results/editor.json', JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));
});
