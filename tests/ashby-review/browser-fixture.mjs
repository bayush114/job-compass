import * as pdfjs from './pdf.min.mjs';
import { fixtureStore } from './ticket-gate.mjs';
import { handleFormTicket } from './form-adapter.mjs';
import { fixtureHtml, tinyPdf } from './synthetic-fixture.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.mjs', import.meta.url).href;
const expected = { job: 'fixture-job', tab: 'fixture-tab', run: 'fixture-run', revision: 'fixture-rev', target: 'desk' };
const source = tinyPdf('0 0 0 rg 5 5 20 10 re f BT /F1 12 Tf 10 30 Td (Fixture text) Tj ET\n');
const bytes = new TextEncoder().encode(source);
const digest = await crypto.subtle.digest('SHA-256', bytes);
const sha256 = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
const nativeCreate = Document.prototype.createElement;
const canvases = [];
document.createElement = function (tag, options) {
  const node = nativeCreate.call(this, tag, options);
  if (tag === 'canvas') canvases.push(node);
  return node;
};

const evidence = { file: 0, pages: 0, text: 0, pixels: 0 };
let passed = 0;
let failed = 0;
const failures = [];
const cases = [
  ['positive', 'VERIFIED'],
  ['dynamic', 'FIELD_DYNAMIC'],
  ['duplicate', 'FIELD_IDENTITY'],
  ['unknown', 'FIELD_CLASSIFICATION'],
  ['missing', 'ATTACHMENT_COUNT'],
  ['wrong', 'ATTACHMENT_MISMATCH'],
  ['replaced', 'ATTACHMENT_CHANGED'],
  ['stale', 'STALE'],
  ['job', 'BINDING'],
  ['tab', 'BINDING'],
  ['run', 'BINDING'],
  ['revision', 'BINDING'],
  ['context', 'CAPTURE'],
  ['sender', 'SENDER'],
  ['replay', 'UNKNOWN_OR_REPLAY'],
];
function select(input, content) {
  const data = new DataTransfer();
  data.items.add(new File([content], 'fixture.pdf', { type: 'application/pdf' }));
  input.files = data.files;
}

for (const [name, expectedCode] of cases) {
  let form;
  try {
    form = new DOMParser().parseFromString(fixtureHtml, 'text/html').querySelector('form');
    document.body.append(form);
    const input = form.querySelector('input[type=file]');
    if (name !== 'missing') select(input, name === 'wrong' ? source.replace('Fixture text', 'Fixture test') : source);
    if (name === 'duplicate') form.prepend(form.firstElementChild.cloneNode(true));
    if (name === 'dynamic' || name === 'unknown') {
      const extra = document.createElement('input');
      extra.type = name === 'dynamic' ? 'checkbox' : 'text';
      const label = document.createElement('label');
      label.append('Extra', extra);
      extra.id = 'extra';
      form.append(label);
    }
    const entry = {
      binding: expected, issued: 100,
      fields: new Map([['answer', { label: 'Fixture answer', required: true, value: 'yes' }]]),
      attachment: { id: 'attachment', label: 'Fixture PDF', name: 'fixture.pdf', length: bytes.length, sha256 },
    };
    const payload = { schema: 1, binding: { ...expected }, ticket: 'synthetic-ticket', approved: true };
    if (['job', 'tab', 'run', 'revision'].includes(name)) payload.binding[name] = 'wrong';
    const sender = { principal: name === 'sender' ? 'other' : 'synthetic-reviewer' };
    let pages = 0;
    const local = {
      form, expected, allowedReviewer: 'synthetic-reviewer', store: fixtureStore([[payload.ticket, entry]]),
      now: () => name === 'stale' ? 60_101 : 100,
      readContext: () => ({
        binding: name === 'context' ? { ...expected, run: 'wrong' } : expected, epoch: 0, complete: true,
      }),
      pdfjs: { getDocument(options) {
        const task = pdfjs.getDocument(options);
        return { destroy: () => task.destroy(), promise: task.promise.then(doc => {
          pages = doc.numPages;
          return doc;
        }) };
      } },
      verifyFacts: async text => {
        if (name === 'replaced') select(input, source);
        if (name === 'positive' && text.trim() === 'Fixture text') evidence.text = 1;
        return text.trim() === 'Fixture text';
      },
    };
    canvases.length = 0;
    let result = await handleFormTicket(payload, sender, local);
    if (name === 'replay') {
      if (result.code !== 'VERIFIED') throw Error('fixture');
      result = await handleFormTicket(payload, sender, local);
    }
    if (name === 'positive') {
      const canvas = canvases[0];
      if (input.files[0] instanceof File && input.files[0].size === bytes.length) evidence.file = 1;
      evidence.pages = pages;
      const pixels = canvas?.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      if (pixels?.some((v, i) => i % 4 === 0 && v < 128 && pixels[i + 3] === 255)) evidence.pixels = 1;
      if (Object.values(evidence).some(value => value !== 1) || canvases.length !== 1 ||
          result.checked !== 1) throw Error('fixture evidence');
    }
    if (result.code !== expectedCode) {
      failures.push({ case: name, code: result.code });
      failed++;
    } else passed++;
  } catch {
    failed++;
    failures.push({ case: name, code: 'FIXTURE_ASSERTION' });
  } finally {
    form?.remove();
  }
}
await fetch('/result', { method: 'POST', body: JSON.stringify({ passed, failed, evidence, failures }) });
