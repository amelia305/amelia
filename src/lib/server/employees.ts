import { Timestamp, FieldValue } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { EmployeeSchema, RoleSchema, type Role, type Gender, type Employee, type IntakePayload, type CsvRow, type CsvIngestResult } from '$lib/types';
import type { TokenResult } from './tokens';
import { tsToDate } from './utils';
import { mapRoleLabel } from './csv';
import { orchestrateInvitation } from './invitation';
import type { ResendLike } from './email';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface EmployeeRow {
  id: string;
  name: string;
  email: string;
  role: Role;
  activeToken?: string;
  archived: boolean;
  latestAssessmentId?: string;
  latestIsme?: number | null;
  latestCompletedAt?: Date | null;
  latestExcludedReason?: 'insufficient_tenure' | null;
  lastInvitationStatus?: 'sent' | 'failed' | null;
}

export interface EmployeeDetail extends EmployeeRow {
  nationalId: string;
  birthDate: string | null;
  gender: Gender | null;
  tenureMonths: number | null;
  lastInvitationSentAt?: Date | null;
}

// Extend the canonical schema to include the `archived` soft-delete flag.
const EmployeeDocSchema = EmployeeSchema.extend({
  archived: z.boolean().optional(),
});

const CreateEmployeeInputSchema = z.object({
  name: z.string().min(1, 'Nombre requerido'),
  email: z.string().email('Correo inválido'),
  role: RoleSchema,
  nationalId: z.string().min(1, 'Cédula requerida'),
});

export type CreateEmployeeInput = z.infer<typeof CreateEmployeeInputSchema>;

// ─── List ─────────────────────────────────────────────────────────────────────

export interface ListOptions {
  showArchived?: boolean;
}

/**
 * List employees for a single company. Filters out archived employees unless
 * `opts.showArchived` is true. `companyId` is always the authoritative scope —
 * never accepted from user input.
 */
export async function listEmployeesForCompany(
  db: Firestore,
  companyId: string,
  opts: ListOptions = {}
): Promise<EmployeeRow[]> {
  const snap = await db
    .collection('companies')
    .doc(companyId)
    .collection('employees')
    .orderBy('createdAt', 'desc')
    .get();

  const rows: EmployeeRow[] = [];
  for (const doc of snap.docs) {
    const parsed = EmployeeDocSchema.safeParse(doc.data());
    if (!parsed.success) continue;
    const archived = parsed.data.archived ?? false;
    if (archived && !opts.showArchived) continue;
    rows.push({
      id: doc.id,
      name: parsed.data.name,
      email: parsed.data.email,
      role: parsed.data.role,
      activeToken: parsed.data.activeToken,
      latestAssessmentId: parsed.data.latestAssessmentId,
      latestIsme: parsed.data.latestIsme ?? null,
      latestCompletedAt: tsToDate(parsed.data.latestCompletedAt as Timestamp | null),
      latestExcludedReason: parsed.data.latestExcludedReason ?? null,
      lastInvitationStatus: parsed.data.lastInvitationStatus ?? null,
      archived,
    });
  }

  return rows;
}

/**
 * Get a single employee by ID, scoped to companyId. Returns null if not found
 * or if the employee belongs to a different company (cross-company guard).
 */
export async function getEmployee(
  db: Firestore,
  employeeId: string,
  companyId: string
): Promise<EmployeeDetail | null> {
  const snap = await db
    .collection('companies')
    .doc(companyId)
    .collection('employees')
    .doc(employeeId)
    .get();

  if (!snap.exists) return null;

  const parsed = EmployeeDocSchema.safeParse(snap.data());
  if (!parsed.success) return null;

  return {
    id: snap.id,
    name: parsed.data.name,
    email: parsed.data.email,
    role: parsed.data.role,
    nationalId: parsed.data.nationalId,
    birthDate: parsed.data.birthDate ?? null,
    gender: parsed.data.gender ?? null,
    tenureMonths: parsed.data.tenureMonths ?? null,
    activeToken: parsed.data.activeToken,
    latestAssessmentId: parsed.data.latestAssessmentId,
    latestIsme: parsed.data.latestIsme ?? null,
    latestCompletedAt: tsToDate(parsed.data.latestCompletedAt as Timestamp | null),
    lastInvitationSentAt: tsToDate(parsed.data.lastInvitationSentAt as Timestamp | null),
    lastInvitationStatus: parsed.data.lastInvitationStatus ?? null,
    archived: parsed.data.archived ?? false,
  };
}

// ─── Create ───────────────────────────────────────────────────────────────────

/**
 * Validate input and create an employee document atomically with an audit
 * entry. `companyId` is passed separately from `input` — it MUST come from
 * `locals.user.companyIds[0]`, never from form data. `actorUid` is the
 * authenticated user's UID (used for audit attribution and `createdBy`).
 */
export async function createEmployee(
  db: Firestore,
  input: unknown,
  companyId: string,
  actorUid: string
): Promise<{ id: string }> {
  const parsed = CreateEmployeeInputSchema.parse(input);
  const now = Timestamp.now();

  const companyRef = db.collection('companies').doc(companyId);
  const employeeRef = companyRef.collection('employees').doc();
  const auditRef = companyRef.collection('audit').doc();

  await db.runTransaction(async (t) => {
    t.set(employeeRef, {
      name: parsed.name,
      email: parsed.email,
      role: parsed.role,
      nationalId: parsed.nationalId,
      birthDate: null,
      gender: null,
      tenureMonths: null,
      createdAt: now,
      createdBy: actorUid,
    });
    t.set(auditRef, {
      action: 'employee.created',
      actorUid,
      timestamp: now,
      meta: { employeeId: employeeRef.id, role: parsed.role },
    });
    t.update(companyRef, {
      'counters.employeesActive': FieldValue.increment(1),
      'counters.updatedAt': now,
    });
  });

  return { id: employeeRef.id };
}

// ─── Intake ───────────────────────────────────────────────────────────────────

/**
 * Pure function — returns a new Employee with intake fields applied.
 * Original object reference is unchanged.
 */
export function applyIntakeAnswers(employee: Employee, intake: IntakePayload): Employee {
  return { ...employee, ...intake };
}

/**
 * Write all 3 intake fields to the employee doc in a single update call.
 * `companyId` and `employeeId` always come from the resolved token doc — never
 * from untrusted request input.
 */
export async function saveIntakeAnswer(
  db: Firestore,
  companyId: string,
  employeeId: string,
  intake: IntakePayload
): Promise<TokenResult<void>> {
  try {
    await db
      .collection('companies')
      .doc(companyId)
      .collection('employees')
      .doc(employeeId)
      .update({
        birthDate: intake.birthDate,
        gender: intake.gender,
        tenureMonths: intake.tenureMonths,
      });
    return { ok: true, value: undefined };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error saving intake';
    return { ok: false, status: 500, message };
  }
}

// ─── Bulk create from CSV ─────────────────────────────────────────────────────

/**
 * Process pre-validated CSV rows sequentially: skip duplicates/invalid entries,
 * create employees and dispatch invitation emails for valid rows.
 *
 * - `deps.companyName` is pre-fetched by the caller so `orchestrateInvitation`
 *   skips the redundant per-row Firestore point-read (see invitation.ts amendment).
 * - Sequential (no Promise.all) to respect Resend rate limits.
 * - De-dup pre-fetch uses `.select('nationalId')` directly — NOT
 *   `listEmployeesForCompany` which intentionally omits nationalId (PII boundary).
 *   Archived employee cedulas still count (RESOLVED open question).
 */
export async function bulkCreateEmployeesFromCsv(
  deps: { db: Firestore; resend: ResendLike; from: string; baseUrl: string; companyName: string },
  companyId: string,
  actorUid: string,
  rows: Array<{ row: number; data: CsvRow }>
): Promise<CsvIngestResult[]> {
  if (rows.length === 0) return [];

  // Pre-fetch all existing nationalIds in one collection read (projection only).
  const snap = await deps.db
    .collection('companies')
    .doc(companyId)
    .collection('employees')
    .select('nationalId')
    .get();

  const existingNationalIds = new Set<string>(
    snap.docs.flatMap((doc) => {
      const parsed = z.string().min(1).safeParse(doc.data()?.['nationalId']);
      return parsed.success ? [parsed.data] : [];
    })
  );

  // Process rows sequentially; accumulate results.
  const results: CsvIngestResult[] = [];
  for (const { row: rowNumber, data: csvRow } of rows) {
    // (1) Role mapping
    const role = mapRoleLabel(csvRow.rol);
    if (role === null) {
      results.push({ kind: 'skipped', reason: 'invalid_role', row: rowNumber });
      continue;
    }

    // (2) Email validation — CsvRowSchema only checks non-empty string, so
    //     format validation happens here, producing the explicit invalid_email reason.
    const emailParsed = z.string().email().safeParse(csvRow.email);
    if (!emailParsed.success) {
      results.push({ kind: 'skipped', reason: 'invalid_email', row: rowNumber });
      continue;
    }

    // (3) Duplicate cedula check (archived employees count)
    if (existingNationalIds.has(csvRow.cedula)) {
      results.push({ kind: 'skipped', reason: 'duplicate_cedula', row: rowNumber });
      continue;
    }

    // (4) Create employee + dispatch invitation
    const { id: employeeId } = await createEmployee(
      deps.db,
      { name: csvRow.nombre, email: csvRow.email, role, nationalId: csvRow.cedula },
      companyId,
      actorUid
    );

    // Add to in-memory set so subsequent rows in the same batch detect the duplicate.
    existingNationalIds.add(csvRow.cedula);

    await orchestrateInvitation({
      db: deps.db,
      companyId,
      employeeId,
      employeeName: csvRow.nombre,
      employeeEmail: csvRow.email,
      actorUid,
      resend: deps.resend,
      from: deps.from,
      baseUrl: deps.baseUrl,
      companyName: deps.companyName,
    });

    results.push({ kind: 'created', employeeId, row: rowNumber });
  }

  return results;
}

// ─── Bulk resend invitations ──────────────────────────────────────────────────

export type BulkResendOutcome = {
  employeeId: string;
  outcome: 'sent' | 'failed' | 'ineligible';
};

/**
 * For each submitted employeeId:
 *   1. Read the employee doc scoped to `companies/{companyId}/employees/{id}`.
 *   2. Mark ineligible if doc missing, parse fails, latestAssessmentId is set,
 *      or latestExcludedReason is set (denorm fields — no assessment reads).
 *   3. Call orchestrateInvitation for eligible employees, passing activeToken
 *      so resolveTokenValue can reuse pending/inProgress tokens.
 *   4. Map ok → 'sent', !ok → 'failed'.
 *
 * Sequential loop (no fan-out) to respect Resend rate limits, matching
 * the pattern used by bulkCreateEmployeesFromCsv.
 */
export async function bulkResendInvitations(
  deps: {
    db: Firestore;
    resend: ResendLike;
    from: string;
    baseUrl: string;
    companyName?: string;
  },
  companyId: string,
  actorUid: string,
  employeeIds: string[]
): Promise<BulkResendOutcome[]> {
  const results: BulkResendOutcome[] = [];

  for (const employeeId of employeeIds) {
    const snap = await deps.db
      .collection('companies')
      .doc(companyId)
      .collection('employees')
      .doc(employeeId)
      .get();

    if (!snap.exists) {
      results.push({ employeeId, outcome: 'ineligible' });
      continue;
    }

    const parsed = EmployeeDocSchema.safeParse(snap.data());
    if (!parsed.success) {
      results.push({ employeeId, outcome: 'ineligible' });
      continue;
    }

    const { latestAssessmentId, latestExcludedReason, archived } = parsed.data;

    if (latestAssessmentId || latestExcludedReason || (archived ?? false)) {
      results.push({ employeeId, outcome: 'ineligible' });
      continue;
    }

    const orchestration = await orchestrateInvitation({
      db: deps.db,
      companyId,
      employeeId,
      employeeName: parsed.data.name,
      employeeEmail: parsed.data.email,
      actorUid,
      activeToken: parsed.data.activeToken,
      resend: deps.resend,
      from: deps.from,
      baseUrl: deps.baseUrl,
      companyName: deps.companyName,
    });

    results.push({ employeeId, outcome: orchestration.ok ? 'sent' : 'failed' });
  }

  return results;
}

// ─── Archive (soft delete) ────────────────────────────────────────────────────

/**
 * Soft-delete an employee by setting `archived: true`. Hard delete is forbidden
 * — assessments reference employeeId and a hard delete would orphan history.
 * Atomic with an audit write. The `companyId` param ensures cross-company
 * writes are impossible: the doc reference is scoped to
 * `companies/{companyId}/employees/{employeeId}`.
 */
export async function archiveEmployee(
  db: Firestore,
  employeeId: string,
  companyId: string,
  actorUid: string
): Promise<void> {
  const companyRef = db.collection('companies').doc(companyId);
  const employeeRef = companyRef.collection('employees').doc(employeeId);
  const auditRef = companyRef.collection('audit').doc();

  await db.runTransaction(async (t) => {
    const snap = await t.get(employeeRef);
    if (!snap.exists) {
      throw new Error(`Employee ${employeeId} not found in company ${companyId}`);
    }
    const parseResult = EmployeeSchema.pick({ latestAssessmentId: true }).safeParse(snap.data());
    const hasCompleted = parseResult.success && !!parseResult.data.latestAssessmentId;
    const now = Timestamp.now();
    t.update(employeeRef, { archived: true });
    t.set(auditRef, {
      action: 'employee.archived',
      actorUid,
      timestamp: now,
      meta: { employeeId },
    });
    t.update(companyRef, {
      'counters.employeesActive': FieldValue.increment(-1),
      'counters.updatedAt': now,
      ...(hasCompleted ? { 'counters.employeesCompleted': FieldValue.increment(-1) } : {}),
    });
  });
}
