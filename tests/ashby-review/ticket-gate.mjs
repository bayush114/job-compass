const keys = ['job', 'tab', 'run', 'revision', 'target'];
const valid = b => b != null && keys.every(k => typeof b[k] === 'string' && b[k].length > 0);
export const same = (a, b) => valid(a) && valid(b) && keys.every(k => a[k] === b[k]);
export const ticketLifetimeMs = 60_000;

// Fixture-only single-process store. No await between lookup and removal.
export function fixtureStore(entries) {
  const pending = new Map(structuredClone(entries));
  return {
    claim(ticket, binding, now) {
      const entry = pending.get(ticket);
      if (!entry) return { code: 'UNKNOWN_OR_REPLAY' };
      if (!same(entry.binding, binding)) return { code: 'BINDING' };
      if (!Number.isSafeInteger(now) || !Number.isSafeInteger(entry.issued) ||
          now < entry.issued || now - entry.issued > ticketLifetimeMs) return { code: 'STALE' };
      pending.delete(ticket);
      return { entry };
    },
  };
}

// Called by Desk using locally provisioned expectations and transport context.
export function deskGate(payload, transport, expected, allowedReviewer, store, now) {
  if (!allowedReviewer || transport?.principal !== allowedReviewer) return { code: 'SENDER' };
  if (payload?.schema !== 1 || typeof payload.ticket !== 'string' ||
      !payload.ticket || !valid(payload.binding)) return { code: 'SCHEMA' };
  if (!same(payload.binding, expected)) return { code: 'BINDING' };
  return store.claim(payload.ticket, expected, now);
}

