import { type Page } from '@playwright/test';
import { orientedJpeg } from './fixtures/images';

const owner = '00000000-0000-4000-8000-000000000001';
export const viewports = [
  { name: 'landscape', width: 1194, height: 834 },
  { name: 'portrait', width: 834, height: 1194 },
] as const;

export async function signedIn(page: Page) {
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: {
        account: { id: owner, email: 'restorer@example.test', state: 'active', role: 'member' },
      },
    }),
  );
  await page.route('**/api/v1/status', (route) => route.fulfill({ json: { status: 'ready' } }));
}

/** A saved project with one surface whose mapping image has a measured assessment. */
export async function editorPath(
  page: Page,
  fixture:
    | 'measured'
    | 'legacy'
    | 'empty'
    | 'impact'
    | 'layers'
    | 'layer-moves'
    | 'layer-style'
    | 'estimate'
    | 'crop' = 'measured',
) {
  await page.goto('/projects');
  return page.evaluate(
    async ({ owner, jpeg, fixture }) => {
      const load = (path: string): Promise<unknown> => import(path);
      const { LocalVault } = (await load(
        '/src/platform/vault/vault.ts',
      )) as typeof import('../src/platform/vault/vault');
      const { newProject, newSurface, localProjects } = (await load(
        '/src/platform/projects/projects.ts',
      )) as typeof import('../src/platform/projects/projects');
      const { measuredAssessments } = (await load(
        '/tests-platform/fixtures/measured-assessment.ts',
      )) as typeof import('./fixtures/measured-assessment');
      const vault = new LocalVault(owner, () => undefined);
      try {
        await vault.openWithoutKey();
        const project = newProject('Editor fixture', 'Wall', 'North face', 'EUR');
        const surface = project.objects[0]!.surfaces[0]!;
        const path = `/projects/${project.id}/surfaces/${surface.id}/edit`;
        if (fixture === 'empty') {
          await localProjects(vault).save(project);
          return path;
        }
        let file = new File([new Uint8Array(jpeg)], 'synthetic.jpg', { type: 'image/jpeg' });
        let workingImage: import('../src/platform/images/types').WorkingImage | undefined;
        if (fixture === 'crop') {
          // Seed a saved working image so the crop flow can run on WebKit without OffscreenCanvas.
          const canvas = document.createElement('canvas');
          canvas.width = 200;
          canvas.height = 100;
          const context = canvas.getContext('2d')!;
          context.fillStyle = '#316783';
          context.fillRect(0, 0, canvas.width, canvas.height);
          const blob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob((image) => {
              if (image) resolve(image);
              else reject(new Error('Crop fixture PNG encoding failed'));
            }, 'image/png');
          });
          file = new File([blob], 'synthetic.png', { type: 'image/png' });
          const size = { width: canvas.width, height: canvas.height };
          workingImage = {
            manifest: {
              version: 1,
              format: 'png',
              embeddedPreview: false,
              pixels: size,
              proxy: size,
              levels: [],
            },
            parts: [blob],
          };
        }
        const image = await vault.files().stage(project.id, file);
        if (workingImage) {
          const { readVault } = (await load(
            '/src/platform/vault/store.ts',
          )) as typeof import('../src/platform/vault/store');
          const { localFiles } = (await load(
            '/src/platform/vault/file-store.ts',
          )) as typeof import('../src/platform/vault/file-store');
          const { imageCipher } = (await load(
            '/src/platform/vault/image-cache.ts',
          )) as typeof import('../src/platform/vault/image-cache');
          const row = (await readVault(owner))!;
          const signal = vault.accessSignal();
          const cipher = await imageCipher(row.remembered!, owner, project.id, image.id);
          const parts = await cipher.sealParts(workingImage, signal);
          await localFiles(owner, row.stamp).writeImage(image.id, project.id, parts, signal);
        }
        surface.images = [{ id: image.id, role: 'mapping' }];
        const measured = measuredAssessments(image.id);
        surface.assessments = [measured.current];
        if (fixture === 'estimate') {
          const { commitDrawing } = (await load(
            '/src/platform/projects/drawing-state.ts',
          )) as typeof import('../src/platform/projects/drawing-state');
          const withoutTreatment = (state: typeof measured.current) =>
            commitDrawing(
              state,
              state.drawing!.filter(({ kind }) => kind !== 'phase'),
            );
          surface.assessments = [withoutTreatment(measured.current)];
          const south = newSurface('South face');
          const other = await vault
            .files()
            .stage(project.id, new File([file], 'south.jpg', { type: file.type }));
          south.images = [{ id: other.id, role: 'mapping' }];
          south.assessments = [withoutTreatment(measuredAssessments(other.id).current)];
          project.objects[0]!.surfaces.push(south);
          await localProjects(vault).save(project);
          return path;
        }
        if (fixture === 'legacy') {
          const state = measured.current;
          state.frame.input = {
            crop: [0, 0, 200, 100],
            rotation: 0,
            skew: 0,
            perspective: 0,
            flip: false,
            rectify: false,
          };
          state.calibration!.input = { method: 'dimensions', unit: 'm', width: 4, height: 2 };
          surface.checkpoints = [measured.checkpoint];
        }
        if (fixture === 'layers' || fixture === 'layer-moves' || fixture === 'layer-style') {
          const { commitDrawing } = (await load(
            '/src/platform/projects/drawing-state.ts',
          )) as typeof import('../src/platform/projects/drawing-state');
          const { rect } = (await load(
            '/src/platform/projects/planar-transform.ts',
          )) as typeof import('../src/platform/projects/planar-transform');
          const rows = measured.current.drawing!;
          let drawing = rows;
          if (fixture === 'layers') {
            drawing = rows.map((row) =>
              row.kind === 'master' ? { ...row, base: [rect([0, 0, 100, 100])] } : row,
            );
          } else if (fixture === 'layer-moves') {
            drawing = [
              ...rows.map((row) => (row.id === 4 ? { ...row, parent: 5 } : row)),
              {
                ...rows[1]!,
                id: 5,
                kind: 'folder',
                name: 'North wall details',
                expanded: false,
                base: undefined,
              },
            ];
          } else {
            // Put a clean mask edge through the center of the fitted image for pixel probes.
            drawing = [
              rows[0]!,
              { ...rows[2]!, fill: 'solid', pattern: undefined, base: [rect([100, 15, 70, 70])] },
            ];
          }
          surface.assessments = [commitDrawing(measured.current, drawing)];
        }
        if (fixture === 'impact') {
          surface.checkpoints = [measured.checkpoint];
          surface.cover = { assetId: image.id };
          project.objects[0]!.cover = { assetId: image.id };
          project.cover = { assetId: image.id };
        }
        const saved = await localProjects(vault).save(project);
        if (fixture === 'impact') {
          const { emptyJournal, journalHead, journalText } = (await load(
            '/src/platform/projects/surface-journal.ts',
          )) as typeof import('../src/platform/projects/surface-journal');
          const assessment = saved.objects[0]!.surfaces[0]!.assessments![0];
          await vault.projects().saveJournal(
            {
              ref: { project: project.id, surface: surface.id, source: image.id },
              expected: 0,
              text: journalText({
                ...emptyJournal(),
                head: await journalHead(assessment),
                drafts: [
                  {
                    layer: 2,
                    undone: [],
                    pending: [
                      {
                        id: 1,
                        action: 'stroke',
                        points: [{ at: [20, 20] }],
                        closed: false,
                        operation: 'add',
                        width: 2,
                        region: [],
                      },
                    ],
                  },
                ],
              }),
            },
            saved.revision,
          );
        }
        return path;
      } finally {
        vault.close();
      }
    },
    { owner, jpeg: Array.from(orientedJpeg), fixture },
  );
}

export const editor = (page: Page, id: string) => page.locator(`[data-control-id="${id}"]`);
