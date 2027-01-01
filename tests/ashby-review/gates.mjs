import { createHash } from 'node:crypto';

import { deskGate, same, ticketLifetimeMs } from './ticket-gate.mjs';
export { deskGate, fixtureStore } from './ticket-gate.mjs';

const result = (code, checked = 0, counts = {}) => ({ code, checked, counts });

const answerCodes = {
  missing: 'ANSWER_MISSING',
  uncertain: 'ANSWER_UNCERTAIN',
  dynamic: 'ANSWER_DYNAMIC',
  mismatch: 'ANSWER_MISMATCH',
  unexpected: 'ANSWER_UNEXPECTED',
  invalid: 'ANSWER_INVALID',
  duplicate: 'ANSWER_DUPLICATE',
  incomplete: 'ANSWER_INCOMPLETE',
};

function compareInventory(expected, inventory) {
  const counts = {};
  let checked = 0;
  const count = reason => { counts[reason] = (counts[reason] ?? 0) + 1; };
  function index(fields) {
    const indexed = new Map();
    for (const field of fields) {
      const id = field?.id;
      if (typeof id !== 'string' || !id || id.trim() !== id) {
        count('invalid');
        continue;
      }
      if (!indexed.has(id)) indexed.set(id, []);
      indexed.get(id).push(field);
    }
    for (const group of indexed.values()) {
      if (group.length > 1) count('duplicate');
    }
    return indexed;
  }

  if (!Array.isArray(expected) || !expected.length || !inventory.length) count('incomplete');
  const wanted = index(Array.isArray(expected) ? expected : []);
  const observed = index(inventory);
  for (const [id, group] of observed) {
    const requirements = wanted.get(id);
    if (!requirements) count('unexpected');
    for (const actual of group) {
      if (actual.state === 'missing' ||
          (actual.state === 'known' && typeof actual.value === 'string' && !actual.value.trim())) {
        count('missing');
      } else if (actual.state === 'dynamic') count('dynamic');
      else if (actual.state !== 'known' || typeof actual.value !== 'string') count('uncertain');
      else if (requirements?.length === 1) {
        const [required] = requirements;
        if (typeof required.value === 'string' && required.value.trim()) {
          if (actual.value !== required.value) count('mismatch');
          else if (group.length === 1) checked++;
        }
      }
    }
  }
  for (const [id, group] of wanted) {
    if (!observed.has(id)) count('missing');
    for (const field of group) {
      if (typeof field.value !== 'string' || !field.value.trim()) count('invalid');
    }
  }
  const reasons = Object.keys(counts);
  const code = reasons.length === 0 ? 'VERIFIED' :
    reasons.length === 1 ? answerCodes[reasons[0]] : 'ANSWER_BLOCKED';
  return result(code, checked, counts);
}

// Called in an independent reviewer context with locally supplied verifiers.
export async function reviewerGate(entry, io, clock) {
  const before = await io.capture();
  if (!same(before?.binding, entry.binding) ||
      typeof before.version !== 'string' || !before.version) return result('CAPTURE');
  const version = before.version;

  const bytes = await io.readAttachment(entry.attachment.id);
  if (!Buffer.isBuffer(bytes)) return result('ATTACHMENT_MISSING');
  const evidence = Buffer.from(bytes);
  if (evidence.length !== entry.attachment.length ||
      createHash('sha256').update(evidence).digest('hex') !== entry.attachment.sha256) {
    return result('ATTACHMENT_MISMATCH');
  }
  const parsed = await io.parse(Buffer.from(evidence));
  if (parsed == null) return result('PARSE');
  if (await io.render(Buffer.from(evidence), parsed) !== true) return result('RENDER');
  const extracted = await io.text(Buffer.from(evidence), parsed);
  if (typeof extracted !== 'string' || !extracted.trim()) return result('TEXT');
  if (await io.facts(extracted, entry.facts) !== true) return result('FACTS');

  const inventory = await io.captureInventory();
  const after = await io.capture();
  if (!same(after?.binding, entry.binding) || after.version !== version) return result('CAPTURE');
  const now = clock();
  if (!Number.isSafeInteger(now) || now < entry.issued ||
      now - entry.issued > ticketLifetimeMs) return result('STALE');
  if (inventory?.schema !== 1 || inventory.complete !== true ||
      !same(inventory.binding, entry.binding) || inventory.version !== version ||
      !Number.isSafeInteger(inventory.capturedAt) ||
      inventory.capturedAt < entry.issued ||
      inventory.capturedAt > now || !Array.isArray(inventory.fields)) {
    return result('ANSWER_INCOMPLETE', 0, { incomplete: 1 });
  }
  return compareInventory(entry.required, inventory.fields);
}

// Public response boundary. Only fixed codes and a count leave the handler.
export async function handle(payload, transport, { expected, allowedReviewer, store, now, io }) {
  try {
    const time = now();
    const claim = deskGate(payload, transport, expected, allowedReviewer, store, time);
    if (!claim.entry) return result(claim.code);
    return await reviewerGate(claim.entry, io, now);
  } catch {
    return result('HANDLER_ERROR');
  }
}
