import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { once } from 'node:events';

const [chrome, libraryRoot, scratch] = process.argv.slice(2);
const files = new Map();
for (const name of ['browser-fixture.mjs', 'form-adapter.mjs', 'ticket-gate.mjs', 'synthetic-fixture.mjs']) {
  files.set('/' + name, await readFile(new URL(name, import.meta.url)));
}
for (const name of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
  files.set('/' + name, await readFile(join(libraryRoot, name)));
}

let receive;
const report = new Promise(resolve => { receive = resolve; });
const server = createServer(async (req, res) => {
  if (req.headers.host !== '127.0.0.1:' + server.address().port) {
    res.writeHead(403).end();
    return;
  }
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, {
      'Content-Type': 'text/html',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'",
    }).end('<!doctype html><meta charset="utf-8"><body><script type="module" src="/browser-fixture.mjs"></script>');
  } else if (req.method === 'GET' && files.has(req.url)) {
    res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(files.get(req.url));
  } else if (req.method === 'POST' && req.url === '/result' &&
      req.headers.origin === 'http://' + req.headers.host) {
    try {
      let body = '';
      for await (const chunk of req) {
        body += chunk.toString();
        if (body.length > 4096) throw Error('oversized');
      }
      const { passed, failed, evidence, failures } = JSON.parse(body);
      const count = n => Number.isInteger(n) && n >= 0 && n <= 15;
      if (!count(passed) || !count(failed) || passed + failed !== 15 ||
          !['file', 'pages', 'text', 'pixels'].every(key => count(evidence?.[key]))) throw Error('result');
      const knownCases = /^(positive|dynamic|duplicate|unknown|missing|wrong|replaced|stale|job|tab|run|revision|context|sender|replay)$/;
      const knownCodes = /^(FIXTURE_ASSERTION|VERIFIED|FIELD_[A-Z_]+|ATTACHMENT_[A-Z_]+|STALE|BINDING|CAPTURE|SENDER|UNKNOWN_OR_REPLAY|HANDLER_ERROR|PARSE|TEXT|RENDER|FACTS|SCHEMA)$/;
      if (!Array.isArray(failures) || failures.length !== failed ||
          !failures.every(f => knownCases.test(f.case) && knownCodes.test(f.code))) throw Error('failures');
      res.writeHead(204).end();
      receive({ passed, failed,
        evidence: { file: evidence.file, pages: evidence.pages, text: evidence.text, pixels: evidence.pixels },
        failures: failures.map(({ case: testCase, code }) => ({ case: testCase, code })) });
    } catch {
      res.writeHead(400).end();
      receive({ code: 'INVALID_REPORT' });
    }
  } else res.writeHead(404).end();
});

let profile;
let child;
let exited;
let watchdog;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  profile = await mkdtemp(join(resolve(scratch), 'chrome-fixture-'));
  const url = 'http://127.0.0.1:' + server.address().port;
  child = spawn(chrome, [
    '--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--metrics-recording-only',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + profile, url,
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let sandboxError = false;
  child.stderr.on('data', chunk => {
    if (/sandbox|operation not permitted|permission denied/i.test(chunk.toString())) sandboxError = true;
  });
  exited = once(child, 'close').then(([code]) => ({
    code: sandboxError ? 'BROWSER_PERMISSION_BARRIER' : 'BROWSER_EXIT', exit: code,
  })).catch(error => ({ code: 'BROWSER_LAUNCH_ERROR', error: error.code }));
  const timeout = new Promise(resolve => {
    watchdog = setTimeout(() => resolve({ code: sandboxError ? 'BROWSER_PERMISSION_BARRIER' : 'FIXTURE_TIMEOUT' }), 18_000);
  });
  const outcome = await Promise.race([report, exited, timeout]);
  console.log(JSON.stringify(outcome));
  if (outcome.passed !== 15) process.exitCode = 1;
} catch (error) {
  console.log(JSON.stringify({ code: 'FIXTURE_START_ERROR', error: error.code ?? 'UNKNOWN' }));
  process.exitCode = 1;
} finally {
  clearTimeout(watchdog);
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill();
    const killTimer = setTimeout(() => child.kill('SIGKILL'), 1500);
    await exited;
    clearTimeout(killTimer);
  }
  server.closeAllConnections();
  server.close();
  if (profile) await rm(profile, { recursive: true, force: true });
}
