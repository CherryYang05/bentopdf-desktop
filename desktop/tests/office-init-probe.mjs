// Diagnostic runner: exercise the stock Office UI with a bounded parent deadline.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { PDFDocument } from 'pdf-lib';
import { launchInstalled, run } from '../scripts/install-check.mjs';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const executablePath = process.env.BENTOPDF_PROBE_EXECUTABLE;
const runtimePath = process.env.BENTOPDF_PROBE_RUNTIME;
const budget = Number(process.env.BENTOPDF_PROBE_TIMEOUT || 45_000);
const label = process.env.BENTOPDF_PROBE_LABEL || 'default';
const output = join(desktop, 'artifacts/office-init-probe', label);
await mkdir(output, { recursive: true });
const profile = await mkdtemp(join(tmpdir(), 'bentopdf-office-probe-'));
const startTime = Date.now();
const report = {
  label,
  startedAt: new Date().toISOString(),
  hostArch: process.arch,
  outcome: 'running',
  console: [],
  milestones: [],
  failures: [],
};
let app, page, timer, failure;
async function workerStacks(browser) {
  const root = await browser.newBrowserCDPSession();
  const { targetInfos } = await root.send('Target.getTargets');
  const result = [];
  let requestId = 0;
  for (const target of targetInfos.filter((t) => t.type === 'worker')) {
    const item = { url: target.url };
    result.push(item);
    const { sessionId } = await root.send('Target.attachToTarget', {
      targetId: target.targetId,
      flatten: false,
    });
    const pending = new Map();
    let paused;
    const pausedEvent = new Promise((resolve) => {
      paused = resolve;
    });
    const listener = (event) => {
      if (event.sessionId !== sessionId) return;
      const message = JSON.parse(event.message);
      if (message.id) pending.get(message.id)?.(message);
      if (message.method === 'Debugger.paused') paused(message.params);
    };
    root.on('Target.receivedMessageFromTarget', listener);
    const send = async (method, params = {}) => {
      const id = ++requestId;
      const response = new Promise((resolve) => pending.set(id, resolve));
      await root.send('Target.sendMessageToTarget', {
        sessionId,
        message: JSON.stringify({ id, method, params }),
      });
      return Promise.race([
        response,
        new Promise((resolve) =>
          setTimeout(() => resolve({ error: 'probe timeout' }), 3000)
        ),
      ]);
    };
    try {
      await send('Debugger.enable');
      await send('Debugger.pause');
      const state = await Promise.race([
        pausedEvent,
        new Promise((resolve) => setTimeout(() => resolve(null), 3000)),
      ]);
      item.frames = state?.callFrames?.map((f) => ({
        functionName: f.functionName,
        url: f.url,
        location: f.location,
      }));
      await send('Debugger.resume');
    } catch (error) {
      item.error = error.message;
    } finally {
      root.off('Target.receivedMessageFromTarget', listener);
      await root.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    }
  }
  await root.detach();
  return result;
}
try {
  const binary =
    executablePath || runtimePath || createRequire(import.meta.url)('electron');
  app = await launchInstalled(binary, profile, executablePath ? [] : [desktop]);
  report.runtime = {
    binaryArch: (await run('lipo', ['-archs', binary])).stdout,
    kind: 'direct binary via CDP',
  };
  console.log('[DEBUG-office-init] Connected:', JSON.stringify(report.runtime));
  page = app.page;
  report.runtime.userAgent = await page.evaluate(() => navigator.userAgent);
  page.setDefaultTimeout(10_000);
  page.on('console', (m) => {
    if (
      /DEBUG-office-init|LibreOffice|Word2PDF|WASM|wasm|warn:|error/i.test(
        m.text()
      )
    )
      report.console.push(m.text());
    if (report.console.length > 60) report.console.shift();
    if (
      /Init progress:|initialized successfully|Conversion complete|DEBUG-office-init/.test(
        m.text()
      )
    ) {
      report.milestones.push({
        milliseconds: Date.now() - startTime,
        message: m.text(),
      });
      console.log('[DEBUG-office-init]', Date.now() - startTime, m.text());
    }
  });
  page.on('requestfailed', (r) =>
    report.failures.push({
      url: new URL(r.url()).pathname,
      error: r.failure()?.errorText,
    })
  );
  await page.waitForURL(/http:\/\/127\.0\.0\.1:\d+\/zh\//);
  const origin = new URL(page.url()).origin;
  await page.addInitScript(() => {
    const BaseWorker = window.Worker;
    globalThis.__officeProbe = {
      created: 0,
      postedInit: 0,
      messages: {},
      progress: [],
    };
    window.Worker = class extends BaseWorker {
      constructor(...args) {
        super(...args);
        globalThis.__officeProbe.created++;
        this.addEventListener('message', (event) => {
          const data = event.data;
          const state = globalThis.__officeProbe;
          if (data?.type)
            state.messages[data.type] = (state.messages[data.type] || 0) + 1;
          if (data?.type === 'progress') {
            state.progress.push(data);
            if (state.progress.length > 8) state.progress.shift();
          }
        });
      }
      postMessage(message, ...options) {
        if (message?.type === 'init') globalThis.__officeProbe.postedInit++;
        return super.postMessage(message, ...options);
      }
    };
  });
  if (process.env.BENTOPDF_PROBE_STOCK_WORKER) {
    const original = await readFile(process.env.BENTOPDF_PROBE_STOCK_WORKER);
    report.workerOverrideRequests = 0;
    await page.route(
      '**/libreoffice-wasm/browser.worker.global.js',
      async (route) => {
        const response = await route.fetch();
        const headers = { ...response.headers() };
        delete headers['content-length'];
        report.workerOverrideRequests++;
        await route.fulfill({ response, headers, body: original });
      }
    );
  }
  if (process.env.BENTOPDF_PROBE_CORES) {
    const cores = Number(process.env.BENTOPDF_PROBE_CORES);
    assert.ok(Number.isInteger(cores) && cores > 0 && cores <= 64);
    report.coreOverrideRequests = [];
    await page.route(
      /\/libreoffice-wasm\/(browser\.worker\.global|soffice\.worker)\.js$/,
      async (route) => {
        const response = await route.fetch();
        const headers = { ...response.headers() };
        delete headers['content-length'];
        delete headers['content-encoding'];
        report.coreOverrideRequests.push(
          new URL(route.request().url()).pathname
        );
        const prefix = `"use strict";Object.defineProperty(navigator,"hardwareConcurrency",{get:()=>${cores},configurable:true});console.log("[DEBUG-office-init] Worker cores",navigator.hardwareConcurrency,location.pathname);\n`;
        await route.fulfill({
          response,
          headers,
          body: prefix + (await response.text()),
        });
      }
    );
  }
  if (process.env.BENTOPDF_PROBE_POOL) {
    const size = Number(process.env.BENTOPDF_PROBE_POOL);
    assert.ok(Number.isInteger(size) && size >= 1 && size <= 32);
    report.poolOverrideRequests = 0;
    await page.route('**/libreoffice-wasm/soffice.js', async (route) => {
      const response = await route.fetch();
      const source = await response.text();
      assert.equal(source.split('var pthreadPoolSize=4;').length - 1, 1);
      const headers = { ...response.headers() };
      delete headers['content-length'];
      delete headers['content-encoding'];
      report.poolOverrideRequests++;
      await route.fulfill({
        response,
        headers,
        body: source.replace(
          'var pthreadPoolSize=4;',
          `var pthreadPoolSize=${size};console.log("[DEBUG-office-init] Actual pthread pool",pthreadPoolSize);`
        ),
      });
    });
  }
  if (process.env.BENTOPDF_PROBE_INIT_YIELD !== undefined) {
    const delay = Number(process.env.BENTOPDF_PROBE_INIT_YIELD);
    assert.ok(Number.isFinite(delay) && delay >= 0 && delay <= 2000);
    report.initYieldOverrideRequests = 0;
    await page.route(
      '**/libreoffice-wasm/browser.worker.global.js',
      async (route) => {
        const response = await route.fetch();
        const source = await response.text();
        const original =
          'this.module=e,this.setupFileSystem(),this.initializeLibreOfficeKit(),this.initialized';
        assert.equal(source.split(original).length - 1, 1);
        const headers = { ...response.headers() };
        delete headers['content-length'];
        delete headers['content-encoding'];
        report.initYieldOverrideRequests++;
        await route.fulfill({
          response,
          headers,
          body: source.replace(
            original,
            `this.module=e,this.setupFileSystem(),await new Promise(resolve=>setTimeout(resolve,${delay})),this.initializeLibreOfficeKit(),this.initialized`
          ),
        });
      }
    );
  }
  if (process.env.BENTOPDF_PROBE_NO_MAIN === '1') {
    report.noInitialRunOverrideRequests = 0;
    await page.route(
      '**/libreoffice-wasm/browser.worker.global.js',
      async (route) => {
        const response = await route.fetch();
        const source = await response.text();
        const original = 'self.Module={';
        assert.equal(source.split(original).length - 1, 1);
        const headers = { ...response.headers() };
        delete headers['content-length'];
        delete headers['content-encoding'];
        report.noInitialRunOverrideRequests++;
        const configured = source.replace(
          original,
          'self.Module={noInitialRun:true,'
        );
        const anchor =
          'this.module=e,this.setupFileSystem(),this.initializeLibreOfficeKit(),this.initialized';
        assert.equal(configured.split(anchor).length - 1, 1);
        await route.fulfill({
          response,
          headers,
          body: configured.replace(
            anchor,
            'this.module=e,this.setupFileSystem(),console.log("[DEBUG-office-init] Actual noInitialRun",this.module.noInitialRun),this.initializeLibreOfficeKit(),this.initialized'
          ),
        });
      }
    );
  }
  await page.goto(`${origin}/zh/word-to-pdf`);
  console.log('[DEBUG-office-init] Stock Word tool loaded');
  await page
    .locator('#file-input')
    .setInputFiles(join(desktop, 'tests/fixtures/office.docx'));
  report.environment = await page.evaluate(() => ({
    hardwareConcurrency: navigator.hardwareConcurrency,
    secure: isSecureContext,
    isolated: crossOriginIsolated,
  }));
  const cdp = await app.browser.newBrowserCDPSession();
  await cdp.send('Browser.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: output,
    eventsEnabled: true,
  });
  cdp.on('Browser.downloadWillBegin', (event) => {
    report.suggestedFilename = basename(event.suggestedFilename);
  });
  const completed = new Promise((resolve) =>
    cdp.on('Browser.downloadProgress', (event) => {
      if (event.state === 'completed') resolve('completed');
      if (event.state === 'canceled') resolve('canceled');
    })
  );
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => resolve('timeout'), budget);
  });
  await page.locator('#process-btn').click();
  console.log('[DEBUG-office-init] Conversion requested');
  report.download = await Promise.race([completed, deadline]);
  report.workerTargets = (await cdp.send('Target.getTargets')).targetInfos
    .filter((t) => t.type === 'worker')
    .map((t) => t.url);
  if (
    report.download !== 'completed' &&
    process.env.BENTOPDF_PROBE_STACKS === '1'
  )
    report.workerStacks = await workerStacks(app.browser);
  report.worker = await page.evaluate(() => globalThis.__officeProbe);
  report.body = (await page.locator('body').innerText({ timeout: 2000 })).slice(
    -1200
  );
  assert.equal(
    report.download,
    'completed',
    '[DEBUG-office-init] Office initialization/conversion did not finish'
  );
  const pdfPath = join(output, report.suggestedFilename);
  const pdf = await PDFDocument.load(await readFile(pdfPath));
  assert.equal(pdf.getPageCount(), 1);
  report.outcome = 'passed';
} catch (error) {
  failure = error;
  report.outcome = 'failed';
  report.error = error.message;
} finally {
  clearTimeout(timer);
  await page
    ?.screenshot({ path: join(output, 'result.png'), timeout: 3000 })
    .catch(() => {});
  const child = app?.process?.();
  if (app)
    await Promise.race([
      app.close().catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
  if (child && child.exitCode === null) child.kill('SIGKILL');
  await rm(profile, { recursive: true, force: true });
  report.finishedAt = new Date().toISOString();
  await writeFile(
    join(output, 'report.json'),
    JSON.stringify(report, null, 2) + '\n'
  );
}
console.log(JSON.stringify(report));
if (failure) process.exitCode = 1;
