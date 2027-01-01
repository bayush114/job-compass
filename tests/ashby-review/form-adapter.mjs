// Browser-side adapter. All arguments except rendered controls come from trusted local code.
import { deskGate, same as sameBinding, ticketLifetimeMs } from './ticket-gate.mjs';

const selectors = 'input,textarea,select,button[aria-pressed],[role=combobox],[role=radio],'
  + '[role=checkbox],[contenteditable],[aria-invalid=true],iframe';
const supported = new Set(['text', 'email', 'tel', 'url', 'number', 'date', 'textarea', 'select-one']);
const hold = code => { throw new Hold(code); };
class Hold extends Error {}

function snapshot(form, trusted, readContext, now) {
  const context = readContext();
  const time = now();
  if (!Number.isSafeInteger(time) || !Number.isSafeInteger(trusted.issued) ||
      time < trusted.issued || time - trusted.issued > ticketLifetimeMs) hold('STALE');
  if (context?.complete !== true || !sameBinding(trusted.binding, context.binding) ||
      !Number.isSafeInteger(context.epoch) || context.epoch < 0 ||
      !form.isConnected || !form.matches('form')) hold('CAPTURE');

  const nodes = [];
  const observed = [];
  const seen = new Set();
  let attachment;
  for (const node of form.querySelectorAll('*')) {
    if (node.shadowRoot || node.localName?.includes('-') || node.hasAttribute?.('is')) {
      hold('FIELD_UNSUPPORTED');
    }
  }
  const controls = new Set([...form.querySelectorAll(selectors), ...form.elements]);
  for (const node of controls) {
    if (node.type === 'hidden' || node.matches('button:not([aria-pressed]):not([role]):not([contenteditable]),input[type=submit],input[type=button],input[type=reset],fieldset,output')) continue;
    const visible = node.getClientRects().length > 0 &&
      node.ownerDocument.defaultView.getComputedStyle(node).visibility === 'visible';
    if (!visible && node.type !== 'file') continue;
    if (node.matches('[aria-invalid=true]')) hold('FIELD_INVALID');
    if (node.matches('[role=combobox],[role=checkbox],[role=radio],[contenteditable],button[aria-pressed]') ||
        ['radio', 'checkbox'].includes(node.type)) hold('FIELD_DYNAMIC');
    if (node.form !== form || node.matches(':disabled') || node.readOnly ||
        node.shadowRoot || (!supported.has(node.type) && node.type !== 'file')) hold('FIELD_UNSUPPORTED');
    const id = node.id;
    const labels = Array.from(node.labels ?? []);
    const label = labels[0]?.textContent.trim();
    if (!id || id.trim() !== id || !label || labels.length !== 1 || seen.has(id)) hold('FIELD_IDENTITY');
    seen.add(id);
    nodes.push(node);
    const required = node.required || node.getAttribute('aria-required') === 'true' || label.endsWith('*');
    if (node.type === 'file') {
      if (attachment || id !== trusted.attachment.id || label !== trusted.attachment.label) {
        hold('ATTACHMENT_CONTEXT');
      }
      if (node.files?.length !== 1) hold('ATTACHMENT_COUNT');
      attachment = { node, file: node.files[0] };
      continue;
    }
    const rule = trusted.fields.get(id);
    if (!rule || rule.label !== label || typeof rule.required !== 'boolean' ||
        rule.required !== Boolean(required)) hold('FIELD_CLASSIFICATION');
    if (typeof node.value !== 'string') hold('FIELD_UNSUPPORTED');
    if (!rule.required && (!rule.approvedBlank || node.value.trim())) hold('FIELD_CLASSIFICATION');
    if (rule.required && (!node.value.trim() || node.value !== rule.value)) hold('FIELD_ANSWER');
    observed.push([id, label, required, node.type, node.value]);
  }
  if (!attachment) hold('ATTACHMENT_COUNT');
  if (observed.length !== trusted.fields.size || !observed.some(row => row[2])) hold('FIELD_INCOMPLETE');
  return { nodes, observed: JSON.stringify(observed), epoch: context.epoch, attachment };
}

async function readSelected({ node, file }, expected) {
  const FileClass = node.ownerDocument.defaultView.File;
  if (!(file instanceof FileClass) || file.name !== expected.name ||
      !/\.pdf$/i.test(file.name) || file.type !== 'application/pdf') hold('ATTACHMENT_TYPE');
  if (file.size < 8 || file.size > 3_000_000 || file.size !== expected.length) hold('ATTACHMENT_MISMATCH');
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    hold('ATTACHMENT_UNREADABLE');
  }
  if (node.files?.length !== 1 || node.files[0] !== file) hold('ATTACHMENT_CHANGED');
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') hold('ATTACHMENT_TYPE');
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
  if (bytes.length !== expected.length || hex !== expected.sha256) hold('ATTACHMENT_MISMATCH');
  return bytes;
}

// PDF.js is the existing extension module supplied by its owning context.
async function checkPdf(bytes, pdfjs, makeCanvas, verifyFacts) {
  let loading;
  try {
    let pdf;
    try {
      loading = pdfjs.getDocument({
        data: bytes, isEvalSupported: false, useWasm: false, disableAutoFetch: true, stopAtErrors: true,
      });
      pdf = await loading.promise;
      if (!Number.isInteger(pdf.numPages) || pdf.numPages < 1 || pdf.numPages > 5) hold('PARSE');
    } catch {
      hold('PARSE');
    }
    let text = '';
    for (let number = 1; number <= pdf.numPages; number++) {
      let page;
      try {
        page = await pdf.getPage(number);
        text += (await page.getTextContent()).items.map(item => item.str ?? '').join('') + '\n';
      } catch {
        hold('TEXT');
      }
      try {
        const viewport = page.getViewport({ scale: 1.6 });
        if (!(viewport.width > 0 && viewport.height > 0 &&
              viewport.width * viewport.height <= 8_000_000)) hold('RENDER');
        const canvas = makeCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        const canvasContext = canvas.getContext('2d');
        if (!canvasContext) hold('RENDER');
        await page.render({ canvasContext, viewport }).promise;
      } catch {
        hold('RENDER');
      }
    }
    if (!text.trim()) hold('TEXT');
    if (await verifyFacts(text) !== true) hold('FACTS');
  } finally {
    await loading?.destroy?.();
  }
}

export async function verifyForm({ form, trusted, readContext, now, pdfjs, verifyFacts }) {
  try {
    const first = snapshot(form, trusted, readContext, now);
    const bytes = await readSelected(first.attachment, trusted.attachment);
    await checkPdf(bytes, pdfjs, (width, height) => {
      const canvas = form.ownerDocument.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      return canvas;
    }, verifyFacts);
    const last = snapshot(form, trusted, readContext, now);
    if (first.epoch !== last.epoch || first.observed !== last.observed ||
        first.nodes.length !== last.nodes.length ||
        first.nodes.some((node, index) => node !== last.nodes[index])) hold('CAPTURE');
    if (first.attachment.file !== last.attachment.file) hold('ATTACHMENT_CHANGED');
    await readSelected(last.attachment, trusted.attachment);
    const final = snapshot(form, trusted, readContext, now);
    if (last.epoch !== final.epoch || last.observed !== final.observed ||
        last.nodes.length !== final.nodes.length ||
        last.nodes.some((node, index) => node !== final.nodes[index])) hold('CAPTURE');
    if (last.attachment.file !== final.attachment.file) hold('ATTACHMENT_CHANGED');
    return { code: 'VERIFIED', checked: trusted.fields.size };
  } catch (error) {
    return { code: error instanceof Hold ? error.message : 'HANDLER_ERROR', checked: 0 };
  }
}


export async function handleFormTicket(payload, transport, local) {
  try {
    const { expected, allowedReviewer, store, now, form, readContext, pdfjs, verifyFacts } = local;
    const claim = deskGate(payload, transport, expected, allowedReviewer, store, now());
    if (!claim.entry) return { code: claim.code, checked: 0 };
    return await verifyForm({ form, trusted: claim.entry, readContext, now, pdfjs, verifyFacts });
  } catch {
    return { code: 'HANDLER_ERROR', checked: 0 };
  }
}
