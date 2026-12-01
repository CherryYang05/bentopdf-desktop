import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { desktopRoot, launchInstalled } from '../scripts/install-check.mjs';

// Use a fresh app process and profile each time: the original Intel failure
// happened in cold engine initialization, before the conversion deadline.
for (let attempt = 1; attempt <= 2; attempt++) {
  test(`Office cold start ${attempt} initializes and exports a real Word document`, { timeout: 160_000 }, async () => {
    const profile = await mkdtemp(join(tmpdir(), 'bentopdf-office-startup-'));
    const output = join(desktopRoot, 'artifacts/office-startup', String(attempt));
    await mkdir(output, { recursive: true });
    const executable = process.env.BENTOPDF_OFFICE_EXECUTABLE;
    const binary = executable || createRequire(import.meta.url)('electron');
    const report = { platform: process.platform, arch: process.arch, attempt, startedAt: new Date().toISOString(), outcome: 'running', diagnostics: [] };
    let app, page, timer, cdp;
    try {
      app = await launchInstalled(binary, profile, executable ? [] : [desktopRoot]);
      page = app.page;
      page.on('console', message => {
        if (message.type() === 'error' || message.type() === 'warning') {
          report.diagnostics.push(message.text());
          if (report.diagnostics.length > 30) report.diagnostics.shift();
        }
      });
      await page.waitForURL(/http:\/\/127\.0\.0\.1:\d+\/zh\//);
      await page.goto(`${new URL(page.url()).origin}/zh/word-to-pdf`);
      await page.locator('#file-input').setInputFiles(join(desktopRoot, 'tests/fixtures/office.docx'));
      cdp = await app.browser.newBrowserCDPSession();
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: output, eventsEnabled: true });
      const completed = new Promise(resolve => cdp.on('Browser.downloadProgress', event => {
        if (event.state === 'completed' || event.state === 'canceled') resolve(event);
      }));
      const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Office cold initialization and Word export exceeded 120 seconds')), 120_000); });
      const started = Date.now();
      await page.locator('#process-btn').click();
      const download = await Promise.race([completed, deadline]);
      assert.equal(download.state, 'completed');
      const bytes = await readFile(join(output, download.guid));
      assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
      await writeFile(join(output, 'word.pdf'), bytes);
      await rm(join(output, download.guid));
      report.elapsedMilliseconds = Date.now() - started;
      report.pdfBytes = bytes.length;
      report.pdfPages = 1;
      report.outcome = 'passed';
    } catch (error) {
      report.outcome = 'failed';
      report.error = error.message;
      report.body = await page?.locator('body').innerText({ timeout: 2000 }).catch(() => '');
      throw error;
    } finally {
      clearTimeout(timer);
      await page?.screenshot({ path: join(output, 'result.png'), timeout: 3000 }).catch(() => {});
      await cdp?.detach().catch(() => {});
      await app?.close();
      await rm(profile, { recursive: true, force: true });
      report.finishedAt = new Date().toISOString();
      await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
      console.log(JSON.stringify(report));
    }
  });
}
