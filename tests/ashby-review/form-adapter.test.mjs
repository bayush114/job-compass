import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { handleFormTicket, verifyForm } from './form-adapter.mjs';
import { fixtureStore } from './ticket-gate.mjs';
import { fixtureHtml, tinyPdf } from './synthetic-fixture.mjs';

function fixture() {
  const source = tinyPdf();
  const file = new File([source], 'fixture.pdf', { type: 'application/pdf' });
  const document = {
    defaultView: { File, getComputedStyle: () => ({ visibility: 'visible' }) },
    createElement: () => ({ getContext: () => ({}) }),
  };
  const form = { isConnected: true, matches: s => s === 'form', ownerDocument: document,
    querySelectorAll: () => form.elements };
  const control = (id, label, properties) => ({
    id, labels: [{ textContent: label }], form, ownerDocument: document,
    getClientRects: () => [1], getAttribute: () => null, matches: () => false,
    ...properties,
  });
  const answer = control('answer', 'Fixture answer', { type: 'text', required: true, value: 'yes' });
  const input = control('attachment', 'Fixture PDF', { type: 'file', files: [file] });
  form.elements = [answer, input];
  const binding = { job: 'fixture', tab: 'tab', run: 'run', revision: 'revision', target: 'desk' };
  const page = {
    getTextContent: async () => ({ items: [{ str: 'Fixture text' }] }),
    getViewport: () => ({ width: 120, height: 60 }),
    render: () => ({ promise: Promise.resolve() }),
  };
  const args = {
    form, now: () => 100, readContext: () => ({ binding, epoch: 0, complete: true }),
    trusted: {
      binding, issued: 100, fields: new Map([['answer', { label: 'Fixture answer', required: true, value: 'yes' }]]),
      attachment: { id: 'attachment', label: 'Fixture PDF', name: file.name, length: file.size,
        sha256: createHash('sha256').update(source).digest('hex') },
    },
    pdfjs: { getDocument: () => ({ promise: Promise.resolve({ numPages: 1, getPage: async () => page }) }) },
    verifyFacts: async text => text.trim() === 'Fixture text',
  };
  return { args, form, answer, input, control, source, file, page };
}

test('native File with generated PDF bytes, DOM and PDF.js doubles', async () => {
  assert.match(fixtureHtml, /type="file"/);
  assert.deepEqual(await verifyForm(fixture().args), { code: 'VERIFIED', checked: 1 });
});

const cases = [
  ['dynamic control', 'FIELD_DYNAMIC', f => f.form.elements.push(f.control('extra', 'Extra', { type: 'checkbox' }))],
  ['unknown optional', 'FIELD_CLASSIFICATION', f => f.form.elements.push(f.control('extra', 'Extra', { type: 'text', value: '' }))],
  ['duplicate field', 'FIELD_IDENTITY', f => f.form.elements.push(f.control('answer', 'Fixture answer', { type: 'text' }))],
  ['unattested context', 'CAPTURE', f => {
    const context = f.args.readContext;
    f.args.readContext = () => ({ ...context(), complete: false });
  }],
  ['incomplete inventory', 'FIELD_INCOMPLETE', f => f.form.elements.shift()],
  ['missing PDF', 'ATTACHMENT_COUNT', f => { f.input.files = []; }],
  ['extra PDF', 'ATTACHMENT_COUNT', f => { f.input.files = [f.file, f.file]; }],
  ['wrong MIME', 'ATTACHMENT_TYPE', f => { f.input.files = [new File([f.source], f.file.name)]; }],
  ['wrong filename', 'ATTACHMENT_TYPE', f => {
    f.input.files = [new File([f.source], 'wrong.pdf', { type: f.file.type })];
  }],
  ['wrong same-size PDF bytes', 'ATTACHMENT_MISMATCH', f => {
    f.input.files = [new File([f.source.replace('Fixture text', 'Fixture test')], f.file.name, { type: f.file.type })];
  }],
  ['mislabelled content', 'ATTACHMENT_TYPE', f => {
    f.input.files = [new File([f.source.replace('%PDF-', 'OTHER')], f.file.name, { type: f.file.type })];
  }],
  ['unreadable PDF', 'ATTACHMENT_UNREADABLE', f => {
    f.file.arrayBuffer = async () => { throw Error('fixture failure'); };
  }],
  ['changed selection', 'ATTACHMENT_CHANGED', f => {
    f.args.verifyFacts = async () => {
      f.input.files = [new File([f.source], f.file.name, { type: f.file.type })];
      return true;
    };
  }],
  ['changed bytes on final read', 'ATTACHMENT_MISMATCH', f => {
    const read = f.file.arrayBuffer.bind(f.file);
    let calls = 0;
    f.file.arrayBuffer = async () => calls++ === 0 ? read() :
      new TextEncoder().encode(f.source.replace('Fixture text', 'Fixture test')).buffer;
  }],
  ['parse failure', 'PARSE', f => { f.args.pdfjs.getDocument = () => { throw Error('fixture failure'); }; }],
  ['render failure', 'RENDER', f => { f.page.render = () => { throw Error('fixture failure'); }; }],
  ['missing text', 'TEXT', f => { f.page.getTextContent = async () => ({ items: [] }); }],
  ['text mismatch', 'FACTS', f => { f.page.getTextContent = async () => ({ items: [{ str: 'Other' }] }); }],
  ['stale capture', 'STALE', f => { f.args.now = () => 60_101; }],
  ['changed capture', 'CAPTURE', f => {
    const context = f.args.readContext;
    let epoch = 0;
    f.args.readContext = () => ({ ...context(), epoch: epoch++ });
  }],
];
for (const [name, code, change] of cases) {
  test(name, async () => {
    const f = fixture();
    change(f);
    assert.deepEqual(await verifyForm(f.args), { code, checked: 0 });
  });
}

test('explicitly approved blank optional', async () => {
  const f = fixture();
  f.form.elements.push(f.control('extra', 'Extra', { type: 'text', value: '' }));
  f.args.trusted.fields.set('extra', { label: 'Extra', required: false, approvedBlank: true });
  assert.deepEqual(await verifyForm(f.args), { code: 'VERIFIED', checked: 2 });
});

test('bundled PDF.js parser and text extraction', { skip: !process.env.FIXTURE_PDFJS_ROOT }, async () => {
  const root = process.env.FIXTURE_PDFJS_ROOT;
  globalThis.DOMMatrix = class {};
  try {
    const pdfjs = await import(root + '/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = root + '/pdf.worker.min.mjs';
    const f = fixture();
    const loading = pdfjs.getDocument({
      data: new Uint8Array(await f.file.arrayBuffer()), useWasm: false, isEvalSupported: false,
      stopAtErrors: true,
    });
    try {
      const pdf = await loading.promise;
      assert.equal(pdf.numPages, 1);
      const content = await (await pdf.getPage(1)).getTextContent();
      assert.equal(content.items.map(item => item.str).join(''), 'Fixture text');
    } finally {
      await loading.destroy();
    }
  } finally {
    delete globalThis.DOMMatrix;
  }
});


test('ticket handler uses trusted entry, consumes once, and ignores payload approval', async () => {
  const { args, input } = fixture();
  const expected = args.trusted.binding;
  const local = { ...args, expected, allowedReviewer: 'fixture-reviewer',
    store: fixtureStore([['ok', args.trusted], ['missing', args.trusted]]) };
  const sender = { principal: 'fixture-reviewer' };
  const payload = { schema: 1, ticket: 'ok', binding: expected, approved: true };
  assert.deepEqual(await handleFormTicket(payload, { principal: 'other' }, local),
    { code: 'SENDER', checked: 0 });
  assert.deepEqual(await handleFormTicket(payload, sender, local),
    { code: 'VERIFIED', checked: 1 });
  assert.deepEqual(await handleFormTicket(payload, sender, local),
    { code: 'UNKNOWN_OR_REPLAY', checked: 0 });
  input.files = [];
  payload.ticket = 'missing';
  assert.deepEqual(await handleFormTicket(payload, sender, local),
    { code: 'ATTACHMENT_COUNT', checked: 0 });
  assert.deepEqual(await handleFormTicket(payload, sender, local),
    { code: 'UNKNOWN_OR_REPLAY', checked: 0 });
});
