import { defineConfig, type PlaywrightTestConfig } from '@playwright/test';
import { devOrigin, filesPorts, previewOrigin } from './tests-platform/files-origins';

// Comma-separated Playwright engines, e.g. FILES_BROWSERS=firefox,webkit (#51). Unset keeps the
// default single Chrome run; the informational CI browser job sets it.
const browsers = (process.env.FILES_BROWSERS ?? '')
  .split(',')
  .map((name) => name.trim())
  .filter(Boolean);

const projects: PlaywrightTestConfig['projects'] = browsers.length
  ? browsers.map((browserName) => ({
      name: browserName,
      use: {
        browserName: browserName as 'chromium' | 'firefox' | 'webkit',
        channel: browserName === 'chromium' && !process.env.CI ? 'chrome' : undefined,
      },
    }))
  : undefined;

export default defineConfig({
  projects,
  testDir: 'tests-platform',
  testMatch: [
    'estimates.browser.ts',
    'estimate-rows.browser.ts',
    'project-treatment-estimate.browser.ts',
    'encrypted-files.browser.ts',
    'image-import.browser.ts',
    'original-pins.browser.ts',
    'project-backups.browser.ts',
    'projects.browser.ts',
    'surface-editor.browser.ts',
    'surface-editor-keyboard.browser.ts',
    'surface-editor-legacy.browser.ts',
    'surface-editor-import.browser.ts',
    'surface-editor-history.browser.ts',
    'surface-editor-measure.browser.ts',
    'surface-editor-brush.browser.ts',
    'surface-editor-pen.browser.ts',
    'surface-editor-layers.browser.ts',
    'surface-editor-layers-style.browser.ts',
    'surface-editor-layers-move.browser.ts',
    'project-browser.browser.ts',
    'bin.browser.ts',
    'bin-states.browser.ts',
    'browser-item-actions.browser.ts',
    'browser-toolbar.browser.ts',
    'project-browser-frame.browser.ts',
    'project-hosting.browser.ts',
    'surface-journal.browser.ts',
    'planar-reference.browser.ts',
    'drawing-geometry.browser.ts',
    'project-reviews.browser.ts',
    'project-review-scopes.browser.ts',
    'scope-too-large.browser.ts',
    'recipient-reports.browser.ts',
    'report-exports.browser.ts',
    'measured-reports.browser.ts',
    'incomplete-assessment.browser.ts',
    'project-trash.browser.ts',
    'admin-layout.browser.ts',
    'admin-references.browser.ts',
  ],
  outputDir: 'test-results/encrypted-files',
  use: { baseURL: devOrigin, channel: browsers.length || process.env.CI ? undefined : 'chrome' },
  webServer: [
    {
      command: `node node_modules/vite/bin/vite.js --config vite.app.config.ts --host 127.0.0.1 --port ${filesPorts.dev} --strictPort`,
      url: devOrigin,
    },
    {
      command: `node node_modules/vite/bin/vite.js build --config vite.app.config.ts && node node_modules/vite/bin/vite.js preview --config vite.app.config.ts --host 127.0.0.1 --port ${filesPorts.preview} --strictPort`,
      url: previewOrigin,
    },
  ],
});
