# Product Requirements Document (PRD)
## Digital OEE Tool — Line 04 Production Terminal

---

### 1. Document Information

| Field | Value |
|---|---|
| Product Name | Digital OEE Tool — Line 04 Production Terminal |
| Version | 1.0 (MVP) |
| Document Status | Draft |
| Date | 2026-05-08 |
| Owner | Manufacturing Operations / Engineering |
| Companion docs | `TDD.md` (technical design — APIs, data model, validation), `ARCHITECTURE.md` (topology) |

> This document captures **what the product must do and why**. Implementation details (API schemas, DDL, validation limits, error codes, configuration) live in `TDD.md`.

---

### 2. Executive Summary

The Digital OEE Tool is a single-page, web-based production terminal that replaces paper-based or spreadsheet-based run tracking on Line 04. Operators start a production run, capture downtime events with reasons in real time, and write the completed session to a structured store. The tool produces queryable data that downstream OEE (Overall Equipment Effectiveness) reporting depends on — uptime, downtime categorization, run duration, and order-level traceability.

---

### 3. Problem Statement

Today, production run data on Line 04 is captured manually. This creates three pain points:

1. **Data fidelity** — Stop reasons, durations, and order numbers are inconsistent or missing, making OEE calculations unreliable.
2. **Latency** — Run data is transcribed at end-of-shift, delaying visibility for supervisors and engineering.
3. **Auditability** — There is no enforced session ID linking a run to its specific downtime events, making root-cause analysis difficult.

The Digital OEE Tool solves these by enforcing structure at the point of capture and persisting directly to the production database.

---

### 4. Goals & Success Metrics

#### 4.1 Goals
- Capture every Line 04 production run digitally with a unique session ID.
- Record every stop event with a reason code and free-text note, linked to its parent session.
- Persist all data in a normalized two-table schema ready for BI consumption.
- Operate on a shop-floor terminal (touchscreen-friendly, large tap targets, high-contrast UI).

#### 4.2 Success Metrics
| Metric | Target |
|---|---|
| % of runs captured digitally | ≥ 95% within 30 days of rollout |
| Data completeness (run + order + style fields populated) | ≥ 90% |
| Time from run completion to data persisted | < 5 seconds |
| Operator training time | < 15 minutes |

---

### 5. Users & Personas

**Primary user — Line 04 Operator**
- Starts shift, runs production, handles stops, completes orders.
- Needs: fast tap-through workflow, clear visual state (running vs. stopped), no typing where avoidable.
- Constraints: gloves, low light, occasional wet hands; minimal patience for slow UIs.

**Secondary user — Shift Supervisor / Production Engineer**
- Does not interact with the terminal directly.
- Consumes data downstream from production-session and downtime tables in BI tools.

---

### 6. Functional Requirements

#### 6.1 Session Lifecycle
| ID | Requirement |
|---|---|
| FR-1 | The system shall generate a unique 6-character alphanumeric Session ID when the operator presses **START RUN**. |
| FR-2 | The system shall start an active-duration timer (HH:MM:SS) when the run begins. |
| FR-3 | The operator shall select a **Category** from: Pattern, Leader, Tailout, Rewash, Redry. |
| FR-4 | The operator shall enter **Run #**, **Order #**, and **Style** (free text). Missing fields default to `"N/A"`. |

#### 6.2 Downtime Capture
| ID | Requirement |
|---|---|
| FR-5 | Pressing **STOP** shall pause the active timer, mark the session "STOPPED" (visual: pulsing red badge), and capture the stop start timestamp. |
| FR-6 | The operator shall select a **Stop Reason** from: Normal Stop, Maint. Mech., Maint. Elec., Wait on Dye, Solenoids. |
| FR-7 | The operator may add free-text **Comments** describing the stop. |
| FR-8 | Pressing **RESUME** shall calculate the stop duration, append a downtime record to the in-memory session, clear the comment field, and restart the active timer. |
| FR-9 | Multiple stop/resume cycles per session shall be supported; each generates a separate downtime record. |

#### 6.3 Completion & Persistence
| ID | Requirement |
|---|---|
| FR-10 | Pressing **COMPLETE & EXPORT** shall finalize the session. If currently stopped, the active stop is closed and recorded. |
| FR-11 | The frontend shall submit the session and all stop events to the backend for persistence. |
| FR-12 | The backend shall persist a session header and one downtime record per stop, atomically — either all rows are saved or none. |
| FR-13 | On success, the operator shall see a success alert and the page shall reload to a fresh state. |
| FR-14 | On a persistence failure, the operator shall see an explicit error message; data shall not be silently lost. |

#### 6.4 UI / Visual State
| ID | Requirement |
|---|---|
| FR-15 | The header shall display a live wall-clock (HH:MM:SS, 24-hour) and a database connection indicator. |
| FR-16 | The "Downtime Capture" section shall be visually disabled until a run is started. |
| FR-17 | Status badge shall switch between green "Running" and pulsing red "STOPPED" to give at-a-glance line state. |

> **API & data model:** see `TDD.md §3 (API Contracts)` and `TDD.md §4 (Data Model)` for the request/response schema and table definitions backing FR-11 through FR-14.

---

### 7. Constraints

#### 7.1 Scope constraints (Out of Scope for v1.0)
- Multi-line support (only Line 04).
- Authentication / per-operator login.
- Editing or deleting a session after export.
- Reporting dashboards (consumed externally via BI tools).
- Offline queue / retry on backend outage.
- Mobile/phone form factors.

#### 7.2 Operational constraints
- One terminal, one operator, one session at a time. Concurrent writers are not supported in v1.0.
- The terminal browser and the backend must be on the same host or reachable LAN — no offline buffer in v1.0.
- Tap targets ≥ 48 px; high-contrast colors; no reliance on hover states (operators wear gloves).
- Tested only on Chromium-based browsers running on shop-floor PCs (Windows 10/11).

#### 7.3 Data & retention constraints
- Sessions are immutable after export. Corrections require a downstream BI annotation, not an in-app edit.
- Daily backups of the session store are an operator runbook responsibility (no automated backup in v1.0).

> **Technical / performance constraints** (latency targets, validation limits, concurrency mechanics) are specified in `TDD.md §5 (Validation), §8 (Performance), §9 (Security)`.

---

### 8. Edge Cases and Error Handling

User-facing behavior the product must guarantee. Implementation paths (status codes, exception types, transaction rollback) live in `TDD.md §6`.

| # | Scenario | Expected user-facing behavior |
|---|---|---|
| EC-1 | Operator hits **COMPLETE** with no stops | Session is exported successfully with zero downtime records. |
| EC-2 | Operator hits **COMPLETE** while still in STOPPED state | The in-progress stop is closed and included in the export. No partial stop is dropped. |
| EC-3 | `Run #`, `Order #`, or `Style` left blank | Recorded as `"N/A"` (FR-4). |
| EC-4 | Stop comment left blank | Recorded as `"No note"`. |
| EC-5 | Operator clicks STOP twice rapidly | Second click is a no-op; only one stop record is opened. |
| EC-6 | Operator clicks COMPLETE twice rapidly | **Known gap (v1.0):** second click surfaces an error to the operator; data is not double-written. v1.1 will disable the button on submit. |
| EC-7 | Payload missing required fields or malformed | Operator sees an explicit error; nothing is saved. |
| EC-8 | Backend / database write fails | Operator sees an explicit error and the in-memory session remains intact for retry — data is not silently lost (FR-14). |
| EC-9 | Operator submits a duplicate session ID | Surfaces as an error to the operator; no rows are written. |
| EC-10 | Browser tab refreshed before COMPLETE | **Known gap (v1.0):** in-memory session is lost. v1.1 will add a localStorage buffer. |
| EC-11 | Network unreachable at COMPLETE | Operator sees an error; the page does **not** reload, so the session can be retried once connectivity returns. |

---

### 9. Acceptance Criteria

The product is considered acceptable for pilot rollout when **all** of the following are demonstrably true.

#### 9.1 Functional acceptance (per FR table)
| ID | Acceptance Criterion |
|---|---|
| AC-1 | Pressing **START RUN** generates a 6-char alphanumeric Session ID displayed in the header (FR-1, FR-2). |
| AC-2 | All five categories appear in the dropdown and are accepted by the backend (FR-3). |
| AC-3 | A run submitted with empty Run/Order/Style fields persists those fields as `"N/A"` (FR-4). |
| AC-4 | Pressing **STOP** flips the badge to pulsing red and pauses the active timer within 100 ms (FR-5, FR-17). |
| AC-5 | All five stop reasons appear in the dropdown and are accepted (FR-6). |
| AC-6 | Pressing **RESUME** appends a stop record with a non-zero duration and the entered note, clears the comment field, and resumes the active timer (FR-7, FR-8). |
| AC-7 | A session with three stop/resume cycles results in one session header and three downtime records, all sharing the same Session ID (FR-9, FR-12). |
| AC-8 | Pressing **COMPLETE & EXPORT** while STOPPED still records the in-progress stop (FR-10, EC-2). |
| AC-9 | Successful export shows a success alert and the page reloads to a fresh state (FR-13). |
| AC-10 | A backend write failure surfaces an explicit error to the operator and leaves the in-memory session intact for retry (FR-14, EC-8). |
| AC-11 | Header shows a live HH:MM:SS wall clock (24-hour) and a DB indicator (FR-15). |
| AC-12 | Downtime Capture section is visually disabled before **START RUN** is pressed (FR-16). |

#### 9.2 Operator-experience acceptance
| ID | Acceptance Criterion |
|---|---|
| AC-13 | Tap targets on the main controls (START / STOP / RESUME / COMPLETE / dropdowns) are large enough to operate reliably with gloves. |
| AC-14 | Wall-clock time from completing a run to seeing the success alert is under 5 seconds (success metric §4.2). |
| AC-15 | A new operator can be trained on the workflow in under 15 minutes (success metric §4.2). |

#### 9.3 Pilot acceptance (rollout gate)
| ID | Acceptance Criterion |
|---|---|
| AC-16 | One full shift on Line 04 captures ≥ 90% of runs digitally with no operator-reported data loss. |
| AC-17 | At least 50 sessions are present in the session store with matching downtime rows over the pilot period. |
| AC-18 | BI consumer can join sessions and downtime on Session ID and reproduce a sample OEE calculation against a manually-tracked control run within 5% tolerance. |

> **Technical acceptance** (API contract tests, performance p95s, durability after kill -9, pytest pass rate) is specified in `TDD.md §10 (Test Coverage Map)`.

---

### 10. Open Questions & Risks

1. **No offline buffer** — If the backend is unreachable at completion, in-memory data may be lost on page reload. *Mitigation: add a localStorage queue with retry in v1.1.*
2. **Single-line scope** — v1.0 supports one terminal. Expanding to multiple lines requires a backend storage upgrade — see `TDD.md §2`.
3. **No automatic backup** — A daily backup is an operational responsibility in v1.0. v1.1 to formalize.
4. **No idempotency on COMPLETE** — Double-clicking can surface an error. v1.1 will disable the button on submit and/or make the insert idempotent (EC-6).
5. **Session ID collisions** — 6-char alphanumeric gives ~2B combinations; collision risk is non-zero at scale. Consider server-generated UUIDs in v2.

---

### 11. Release Plan

| Phase | Scope | Exit Criteria |
|---|---|---|
| Dev | Existing code; local terminal | All FR-1 through FR-17 verified manually; AC-1 through AC-15 pass |
| Pilot | One terminal on Line 04, one shift | AC-16, AC-17 met |
| Rollout | All Line 04 shifts | 95% digital capture rate sustained for one week (success metric §4.2) |
| v1.1 | Address open questions §10 | Offline buffer, automated backups, COMPLETE-button debounce / idempotent insert |
