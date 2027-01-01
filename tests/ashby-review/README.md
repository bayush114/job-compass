# Offline reviewer-to-Desk candidate

Synthetic test candidate only. Deployment and live acceptance are out of scope.
Run with the existing Node runtime using `node --test gates.test.mjs`.

Desk invokes `deskGate` at the inbound message boundary. The eventual browser
adapter must derive the principal from authenticated sender metadata and map it
to a locally configured reviewer allowlist. The wire request carries only the
schema, opaque ticket, and job/tab/run/revision/target binding. Desk must obtain
the expected binding and clock locally. This fixture uses a 60-second ticket
window and consumes the ticket before review, including failed reviews. Retry
requires a newly issued ticket. The Map claim is synchronous and single-process.
Production requires an atomic durable transaction across browser contexts and
restarts that checks binding, lifetime, and consumption before marking used.

The reviewer invokes `reviewerGate` in an independent local context. Supply
the trusted record and attachment reference locally. Bind captures to the
current draft and use a version that changes on every relevant mutation to
the attachment or answer inventory. Use an authorized attachment reader and
real PDF parser, renderer, text extraction, and facts verification. Build the
field inventory by independently enumerating the active draft, preserving
duplicate IDs in an array. The trusted local capture adapter must attest
completeness using schema 1, the same binding and capture version, and a
timestamp within the ticket window and no later than review completion.
The ticket must still be fresh at completion. A legacy Map, partial capture,
empty expectations, or empty observations block verification. The fixture
assumes every observed field is required and blocks unexpected fields. Optional
fields would require an explicitly trusted classification before support.

Compare observed values against trusted expectations. The response counts
successful unambiguous matches in `checked`. Reason counts tally missing IDs,
answer observations by failure reason, unexpected IDs, duplicate groups per
inventory, invalid entries, and completeness failures. One field can
contribute to several reasons. Failed capture metadata blocks comparison.
The tests supply synthetic bytes, completeness metadata, and verifiers.

`handle` shows offline composition of the two gates. Keep trusted records and
verification evidence inside the local boundary. Only a fixed code and sanitized counts
make up the response. The candidate contains no submission route. Normal
installation would require browser adapters, durable storage, the verification
dependencies above, and separate authorization to install and validate them.

## Browser form adapter candidate

`form-adapter.mjs` adds a separate read-only entry point for a trusted
extension form context. Supply one independently identified, fully covered
native form and a local context reader that attests completeness and returns a
mutation epoch. The epoch must advance for relevant control, binding, and
attachment changes, including changes between snapshots. The adapter checks
both descendants and associated controls. It accepts labelled, stable-ID
native scalar controls and one trusted PDF file input. Unsupported controls and
custom choice widgets cause HOLD. Optional fields are accepted only with an
explicit trusted blank approval. The caller must establish coverage of the
actual form before enabling verification, including ruling out fields outside
the supplied form and inaccessible controls.

The adapter reads the selected File twice, verifies metadata, PDF signature
and SHA-256, and compares selection, control snapshots, binding and epoch. It
uses PDF.js document loading, text extraction, and detached canvas rendering
before invoking an independently supplied facts verifier. The adapter does
not wire extension transport or installation. The local `handleFormTicket`
entry point uses the shared Desk ticket gate before invoking the form adapter.
Only the claimed local record configures field and attachment verification.

`synthetic-fixture.mjs` defines disposable HTML and generates a one-page
synthetic PDF. Run `node --test *.test.mjs` for the fixture suite. Set
`FIXTURE_PDFJS_ROOT` to the existing reviewer library directory to enable
the real bundled parser/text test. That test uses the actual bundled worker
module through Node's PDF.js fake-worker path and an import-only DOMMatrix
stub. Form enumeration and render control flow use doubles. Real browser DOM
coverage and canvas rendering require a separately authorized fixture run.


## Isolated browser fixture

Run `node run-browser-fixture.mjs CHROME REVIEWER_LIBRARY_DIR SCRATCH_DIR`
with an existing Chrome executable, the existing bundled reviewer PDF.js
directory, and task-owned writable scratch. The runner serves only fixture
modules and the two bundled PDF.js modules on an ephemeral loopback address.
It launches ordinary headless Chrome with a unique disposable profile and
always closes the listener and removes that profile. The browser cases use
only synthetic transport metadata and report fixed codes and counts. The
positive case checks a native selected File, exact extracted text, one PDF page
and nonblank canvas pixels. The negative cases check form controls, attachment
state, binding, freshness, sender metadata and replay.

GitHub Actions runs this fixture on an isolated standard Linux runner with pinned
PDF.js 5.6.205 and preinstalled Chrome. The CI result is the source of truth
for browser acceptance. No live sites, profiles, secrets or applicant data are used. Node covers the shared ticket-to-form
handler with DOM and canvas doubles, and separately exercises the real bundled
PDF.js parser and text extraction.
