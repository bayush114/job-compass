import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { fixtureStore, handle } from './gates.mjs';

const known = (id = 'required', value = 'yes') => ({ id, state: 'known', value });

function fixture(required = [{ id: 'required', value: 'yes' }]) {
  const binding = { job: 'job', tab: 'tab', run: 'run', revision: 'r1', target: 'desk' };
  const bytes = Buffer.from('synthetic attachment marker');
  const attachment = {
    id: 'fixture', length: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
  };
  const entry = { binding, issued: 100, attachment, facts: 'fixture fact',
    required };
  const payload = { schema: 1, ticket: 'one', binding: { ...binding } };
  const transport = { principal: 'reviewer-fixture' };
  const io = {
    capture: async () => ({ binding, version: 'stable' }),
    readAttachment: async id => id === 'fixture' ? bytes : null,
    parse: async data => data.equals(bytes) ? { marker: true } : null,
    render: async (data, parsed) => data.equals(bytes) && parsed.marker,
    text: async data => data.toString(),
    facts: async (text, expected) => text === bytes.toString() && expected === 'fixture fact',
    captureInventory: async () => ({
      schema: 1, complete: true, binding, version: 'stable', capturedAt: 100,
      fields: [known()],
    }),
    submit: () => assert.fail('submit must never be called'),
  };
  const config = {
    expected: binding, allowedReviewer: transport.principal,
    store: fixtureStore([['one', entry]]), now: () => 100, io,
  };
  return { payload, transport, config, io, run: () => handle(payload, transport, config) };
}

test('sanitized verification and concurrent single consumption with no submit', async () => {
  const f = fixture();
  let submits = 0;
  f.io.submit = () => { submits++; };
  assert.deepEqual(await Promise.all([f.run(), f.run()]), [
    { code: 'VERIFIED', checked: 1, counts: {} },
    { code: 'UNKNOWN_OR_REPLAY', checked: 0, counts: {} },
  ]);
  assert.equal(submits, 0);
});

function inventory(f, changes) {
  const capture = f.io.captureInventory;
  f.io.captureInventory = async () => ({ ...await capture(), ...changes });
}
const answer = (f, state, value) => inventory(f, { fields: [{ id: 'required', state, value }] });
const cases = [
  ['SENDER', f => { f.payload.principal = f.transport.principal; f.transport.principal = 'fake'; }],
  ['SCHEMA', f => { f.payload.schema = 2; }],
  ['BINDING', f => { f.payload.binding.target = 'other'; }],
  ['BINDING', f => { f.payload.binding.revision = 'other'; }],
  ['BINDING', f => {
    f.payload.binding.run = 'other'; f.config.expected = { ...f.payload.binding };
  }],
  ['STALE', f => { f.config.now = () => 60101; }],
  ['CAPTURE', f => {
    const capture = f.io.capture;
    let count = 0;
    f.io.capture = async () => ({ ...await capture(), version: String(count++) });
  }],
  ['ATTACHMENT_MISSING', f => { f.io.readAttachment = async () => null; }],
  ['ATTACHMENT_MISMATCH', f => {
    const read = f.io.readAttachment;
    f.io.readAttachment = async id => Buffer.alloc((await read(id)).length);
  }],
  ['PARSE', f => { f.io.parse = async () => null; }],
  ['RENDER', f => { f.io.render = async () => false; }],
  ['TEXT', f => { f.io.text = async () => ''; }],
  ['FACTS', f => { f.io.facts = async () => false; }],
  ['ANSWER_MISSING', f => { answer(f, 'missing'); }],
  ['ANSWER_UNCERTAIN', f => { answer(f, 'uncertain'); }],
  ['ANSWER_DYNAMIC', f => { answer(f, 'dynamic'); }],
  ['ANSWER_MISMATCH', f => { answer(f, 'known', 'no'); }],
  ['HANDLER_ERROR', f => { f.io.capture = async () => { throw Error('private fixture error'); }; }],
];
for (const [index, [code, change]] of cases.entries()) {
  test(code + ' case ' + (index + 1), async () => {
    const f = fixture();
    change(f);
    const reason = code.startsWith('ANSWER_') ? code.slice(7).toLowerCase() : null;
    assert.deepEqual(await f.run(), { code, checked: 0, counts: reason ? { [reason]: 1 } : {} });
  });
}


const required = (id = 'required') => ({ id, value: 'yes' });
const regressions = [
  ['legacy Map with unexpected dynamic field', [required()], f => {
    f.io.captureInventory = async () => new Map([
      ['required', known()], ['extra', { state: 'dynamic' }],
    ]);
  }, 'ANSWER_INCOMPLETE', { incomplete: 1 }],
  ['empty expectations with nonempty legacy Map', [], f => {
    f.io.captureInventory = async () => new Map([['required', known()]]);
  }, 'ANSWER_INCOMPLETE', { incomplete: 1 }],
  ['complete inventory with extra dynamic field', [required()], f => {
    inventory(f, { fields: [known(), { id: 'extra', state: 'dynamic' }] });
  }, 'ANSWER_BLOCKED', { unexpected: 1, dynamic: 1 }, 1],
  ['empty expectations with complete inventory', [], () => {},
    'ANSWER_BLOCKED', { incomplete: 1, unexpected: 1 }],
  ['duplicate actual', [required()], f => inventory(f, { fields: [known(), known()] }),
    'ANSWER_DUPLICATE', { duplicate: 1 }],
  ['duplicate expected', [required(), required()], () => {},
    'ANSWER_DUPLICATE', { duplicate: 1 }],
  ['missing observed field', [required(), required('absent')], () => {},
    'ANSWER_MISSING', { missing: 1 }, 1],
  ['empty observed inventory', [required()], f => inventory(f, { fields: [] }),
    'ANSWER_BLOCKED', { incomplete: 1, missing: 1 }],
  ['incomplete inventory', [required()], f => inventory(f, { complete: false }),
    'ANSWER_INCOMPLETE', { incomplete: 1 }],
  ['unknown completeness', [required()], f => inventory(f, { complete: undefined }),
    'ANSWER_INCOMPLETE', { incomplete: 1 }],
  ['wrong inventory capture version', [required()], f => inventory(f, { version: 'other' }),
    'ANSWER_INCOMPLETE', { incomplete: 1 }],
  ['wrong inventory binding', [required()], f => inventory(f, { binding: {} }),
    'ANSWER_INCOMPLETE', { incomplete: 1 }],
  ['inventory predates ticket', [required()], f => inventory(f, { capturedAt: 99 }),
    'ANSWER_INCOMPLETE', { incomplete: 1 }],
  ['ticket expires during review', [required()], f => {
    let calls = 0;
    f.config.now = () => calls++ === 0 ? 100 : 60101;
  }, 'STALE', {}],
  ['future inventory', [required()], f => inventory(f, { capturedAt: 101 }),
    'ANSWER_INCOMPLETE', { incomplete: 1 }],
  ['unknown field state', [required()], f => answer(f, 'unknown'),
    'ANSWER_UNCERTAIN', { uncertain: 1 }],
  ['unknown field ID', [required()], f => inventory(f, { fields: [known('extra')] }),
    'ANSWER_BLOCKED', { unexpected: 1, missing: 1 }],
  ['invalid actual and expected IDs', [required('')], f => inventory(f, { fields: [known(' ')] }),
    'ANSWER_INVALID', { invalid: 2 }],
  ['blank required value', [required()], f => answer(f, 'known', ''),
    'ANSWER_MISSING', { missing: 1 }],
  ['mixed failures preserve counts', [required(), required('bad'), required('absent')], f => {
    inventory(f, { fields: [known(), known('bad', 'no'), { id: 'extra', state: 'uncertain' }] });
  }, 'ANSWER_BLOCKED', { mismatch: 1, unexpected: 1, uncertain: 1, missing: 1 }, 1],
];
for (const [name, expectations, change, code, counts, checked = 0] of regressions) {
  test(name, async () => {
    const f = fixture(expectations);
    change(f);
    assert.deepEqual(await f.run(), { code, checked, counts });
  });
}
