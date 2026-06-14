import { FieldValue } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import {
  CompanySchema,
  CompanyCountersSchema,
  AssessmentSchema,
  type AuditAction,
  type CompanyStats,
  type Role,
  type RoleStats,
} from '$lib/types';
import { computeCompanyStats } from '$lib/server/scoring';
import { listEmployeesForCompany } from '$lib/server/employees';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CompanyWithId {
  id: string;
  name: string;
  companyAdminUid: string | null;
  partnerUid: string;
  pendingAdminEmail?: string | null;
  stats?: Omit<CompanyStats, 'updatedAt'>;
  counters?: { tokensCreated: number; employeesActive: number; employeesCompleted: number };
}

export interface AssessmentSummary {
  id: string;
  employeeId: string;
  role: Role;
  isme: number | null;
  completedAt: unknown;
  excludedFromStats: boolean;
}

export interface CompanyDashboard {
  company: CompanyWithId;
  stats: Omit<CompanyStats, 'updatedAt'>;
  recentAssessments: AssessmentSummary[];
  excludedCount: number;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

export const PartnerAssessmentRowSchema = AssessmentSchema.pick({
  role: true,
  isme: true,
  scoresByPillar: true,
  completedAt: true,
  excludedFromStats: true,
  excludedReason: true,
});

export type PartnerAssessmentRow = z.infer<typeof PartnerAssessmentRowSchema>;

export type PillarAverages = Record<'p1' | 'p2' | 'p3' | 'p4' | 'p5' | 'p6', number | null>;

export const AssessmentRowSchema = AssessmentSchema.pick({
  employeeId: true,
  role: true,
  isme: true,
  completedAt: true,
  excludedFromStats: true,
});

/** Type predicate that narrows an assessment entry to one with a non-null isme. */
function hasIsme(a: { role: Role; isme: number | null; excludedFromStats?: boolean }): a is { role: Role; isme: number; excludedFromStats?: boolean } {
  return a.isme !== null;
}

/**
 * Pure function: reduces an array of assessments into CompanyStats using the
 * existing `computeCompanyStats` accumulator. Does NOT read from Firestore.
 * Excludes assessments with `excludedFromStats: true` from the ISME calculation
 * and returns `excludedCount` for informational display.
 */
export function recomputeCompanyStats(
  assessments: Array<{ role: Role; isme: number | null; excludedFromStats?: boolean }>
): Omit<CompanyStats, 'updatedAt'> & { excludedCount: number } {
  const emptyRole: RoleStats = { avgIsme: 0, count: 0 };
  const emptyStats = {
    weightedIsme: 0,
    byRole: {
      executive: emptyRole,
      middleManagement: emptyRole,
      operational: emptyRole,
    },
  };

  const excludedCount = assessments.filter((a) => a.excludedFromStats).length;
  const active = assessments.filter((a) => !a.excludedFromStats).filter(hasIsme);

  if (active.length === 0) {
    return { ...emptyStats, excludedCount };
  }

  const stats = active.reduce<Omit<CompanyStats, 'updatedAt'>>(
    (prev, assessment) => computeCompanyStats(prev, assessment),
    {
      weightedIsme: 0,
      byRole: {
        executive: { avgIsme: 0, count: 0 },
        middleManagement: { avgIsme: 0, count: 0 },
        operational: { avgIsme: 0, count: 0 },
      },
    }
  );

  return { ...stats, excludedCount };
}

// ─── Firestore reads ──────────────────────────────────────────────────────────

/**
 * Fetch company docs for all companyIds the admin owns.
 * Silently skips IDs that do not exist or fail schema validation.
 */
export async function listCompaniesForAdmin(
  db: Firestore,
  companyIds: string[]
): Promise<CompanyWithId[]> {
  if (companyIds.length === 0) return [];

  const snaps = await Promise.all(
    companyIds.map((id) => db.collection('companies').doc(id).get())
  );

  const result: CompanyWithId[] = [];
  for (const snap of snaps) {
    if (!snap.exists) continue;
    const parsed = CompanySchema.safeParse(snap.data());
    if (!parsed.success) continue;
    const s = parsed.data.stats;
    result.push({
      id: snap.id,
      name: parsed.data.name,
      companyAdminUid: parsed.data.companyAdminUid,
      partnerUid: parsed.data.partnerUid,
      stats: s ? { weightedIsme: s.weightedIsme, byRole: s.byRole } : undefined,
    });
  }
  return result;
}

/**
 * Fetch all assessment docs for a company (subcollection).
 * Returns only the fields needed for stats + recent-assessment display.
 */
export async function listAssessmentsForCompany(
  db: Firestore,
  companyId: string
): Promise<AssessmentSummary[]> {
  const snap = await db
    .collection('companies')
    .doc(companyId)
    .collection('assessments')
    .orderBy('completedAt', 'desc')
    .get();

  const result: AssessmentSummary[] = [];
  for (const doc of snap.docs) {
    const parsed = AssessmentRowSchema.safeParse(doc.data());
    if (!parsed.success) continue;
    result.push({
      id: doc.id,
      employeeId: parsed.data.employeeId,
      role: parsed.data.role,
      isme: parsed.data.isme,
      completedAt: parsed.data.completedAt,
      excludedFromStats: parsed.data.excludedFromStats,
    });
  }
  return result;
}

/**
 * Fetch the N most recent assessment docs for a company using a server-side limit.
 */
export async function listRecentAssessmentsForCompany(
  db: Firestore,
  companyId: string,
  limit: number
): Promise<AssessmentSummary[]> {
  const snap = await db
    .collection('companies')
    .doc(companyId)
    .collection('assessments')
    .orderBy('completedAt', 'desc')
    .limit(limit)
    .get();

  const result: AssessmentSummary[] = [];
  for (const doc of snap.docs) {
    const parsed = AssessmentRowSchema.safeParse(doc.data());
    if (!parsed.success) continue;
    result.push({
      id: doc.id,
      employeeId: parsed.data.employeeId,
      role: parsed.data.role,
      isme: parsed.data.isme,
      completedAt: parsed.data.completedAt,
      excludedFromStats: parsed.data.excludedFromStats,
    });
  }
  return result;
}

/**
 * Build the dashboard payload for a single company.
 * Stats are read from the denormalized `company.stats` field (kept current by
 * `submitAssessment`). Only the N most recent assessments are fetched.
 * `excludedCount` is sourced from the employee denorm field `latestExcludedReason`
 * (ADR-003 pattern — no full assessment scan performed).
 */
export async function buildCompanyDashboard(
  db: Firestore,
  company: CompanyWithId,
  recentLimit = 10
): Promise<CompanyDashboard> {
  const [recentAssessments, employees] = await Promise.all([
    listRecentAssessmentsForCompany(db, company.id, recentLimit),
    listEmployeesForCompany(db, company.id),
  ]);
  const excludedCount = employees.filter(
    (e) => e.latestExcludedReason === 'insufficient_tenure'
  ).length;
  const stats = company.stats ?? recomputeCompanyStats([]);
  return { company, stats, recentAssessments, excludedCount };
}

// ─── Partner company detail ───────────────────────────────────────────────────

/**
 * Fetch a single company by ID, returning it only when `partnerUid` matches
 * the caller. Both "not found" and "wrong owner" return null (no existence oracle).
 */
export async function getCompanyForPartner(
  db: Firestore,
  companyId: string,
  partnerUid: string
): Promise<CompanyWithId | null> {
  const snap = await db.collection('companies').doc(companyId).get();
  if (!snap.exists) return null;

  const parsed = CompanySchema.safeParse(snap.data());
  if (!parsed.success) return null;
  if (parsed.data.partnerUid !== partnerUid) return null;

  const s = parsed.data.stats;
  const countersResult = parsed.data.counters
    ? CompanyCountersSchema.safeParse(parsed.data.counters)
    : null;
  const c = countersResult?.success ? countersResult.data : undefined;

  return {
    id: snap.id,
    name: parsed.data.name,
    companyAdminUid: parsed.data.companyAdminUid,
    partnerUid: parsed.data.partnerUid,
    pendingAdminEmail: parsed.data.pendingAdminEmail ?? null,
    stats: s ? { weightedIsme: s.weightedIsme, byRole: s.byRole } : undefined,
    counters: c
      ? {
          tokensCreated: c.tokensCreated,
          employeesActive: c.employeesActive,
          employeesCompleted: c.employeesCompleted,
        }
      : undefined,
  };
}

/**
 * Fetch all assessments for a company in descending completedAt order,
 * returning only anonymous fields (no employeeId / PII). Docs that fail
 * schema validation are silently skipped.
 */
export async function listAnonymousAssessmentsForCompany(
  db: Firestore,
  companyId: string
): Promise<PartnerAssessmentRow[]> {
  const snap = await db
    .collection('companies')
    .doc(companyId)
    .collection('assessments')
    .orderBy('completedAt', 'desc')
    .get();

  const result: PartnerAssessmentRow[] = [];
  for (const doc of snap.docs) {
    const parsed = PartnerAssessmentRowSchema.safeParse(doc.data());
    if (!parsed.success) continue;
    result.push(parsed.data);
  }
  return result;
}

/**
 * Pure function: compute per-pillar averages across non-excluded rows.
 * Returns null for any pillar with zero contributing rows.
 */
export function computePillarAverages(rows: PartnerAssessmentRow[]): PillarAverages {
  const contributing = rows.filter((r) => !r.excludedFromStats && r.scoresByPillar !== null);
  const pillarKeys = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'] as const;

  const result = {} as PillarAverages;
  for (const key of pillarKeys) {
    const values = contributing
      .map((r) => r.scoresByPillar?.[key])
      .filter((v): v is number => v !== undefined && v !== null);
    result[key] = values.length === 0 ? null : Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  }
  return result;
}

// ─── Partner portfolio ────────────────────────────────────────────────────────

export interface PartnerPortfolioRow {
  id: string;
  name: string;
  weightedIsme: number | null;
  tokensCreated: number;
  employeesActive: number;
  employeesCompleted: number;
  completionPct: number | null;
  companyAdminUid: string | null;
  adminStatus: 'active' | 'pending';
}

/**
 * Compute completion percentage clamped to [0, 100].
 * Returns null when `active === 0` (renders as "—" in the UI).
 * Clamped because archiving a non-completed employee decrements `employeesActive`
 * without touching `employeesCompleted`, which can produce completed > active
 * transiently (ADR-006).
 */
export function computeCompletionPct(completed: number, active: number): number | null {
  if (active === 0) return null;
  return Math.min(100, Math.round((completed / active) * 100));
}

// ─── renameCompany ────────────────────────────────────────────────────────────

class RenameNotFoundError extends Error {}

export async function renameCompany(
  db: Firestore,
  input: { companyId: string; partnerUid: string; name: string; actorUid: string }
): Promise<{ ok: true } | { ok: false; reason: 'not_found' }> {
  const { companyId, partnerUid, name, actorUid } = input;
  const companyRef = db.collection('companies').doc(companyId);
  const auditRef = db.collection('companies').doc(companyId).collection('audit').doc();

  try {
    await db.runTransaction(async (t) => {
      const snap = await t.get(companyRef);
      if (!snap.exists) throw new RenameNotFoundError();

      const data = snap.data();
      if (!data || data['partnerUid'] !== partnerUid) throw new RenameNotFoundError();

      const oldName: unknown = data['name'];

      t.update(companyRef, { name });
      t.set(auditRef, {
        action: 'company.renamed' satisfies AuditAction,
        actorUid,
        timestamp: FieldValue.serverTimestamp(),
        meta: { companyId, oldName, newName: name },
      });
    });
  } catch (err) {
    if (err instanceof RenameNotFoundError) return { ok: false, reason: 'not_found' };
    throw err;
  }

  return { ok: true };
}

/**
 * Fetch all companies for a partner, returning only company-level aggregates.
 * No employee subcollection is read — PII boundary preserved (ADR-006).
 */
export async function listCompaniesForPartner(
  db: Firestore,
  partnerUid: string
): Promise<PartnerPortfolioRow[]> {
  const snap = await db
    .collection('companies')
    .where('partnerUid', '==', partnerUid)
    .get();

  const result: PartnerPortfolioRow[] = [];
  for (const doc of snap.docs) {
    const parsed = CompanySchema.safeParse(doc.data());
    if (!parsed.success) continue;

    const counters = parsed.data.counters
      ? CompanyCountersSchema.safeParse(parsed.data.counters)
      : null;
    const c = counters?.success ? counters.data : null;

    const tokensCreated = c?.tokensCreated ?? 0;
    const employeesActive = c?.employeesActive ?? 0;
    const employeesCompleted = c?.employeesCompleted ?? 0;

    result.push({
      id: doc.id,
      name: parsed.data.name,
      companyAdminUid: parsed.data.companyAdminUid,
      adminStatus: parsed.data.companyAdminUid === null ? 'pending' : 'active',
      weightedIsme: parsed.data.stats?.weightedIsme ?? null,
      tokensCreated,
      employeesActive,
      employeesCompleted,
      completionPct: computeCompletionPct(employeesCompleted, employeesActive),
    });
  }
  return result;
}

// Partial schema used only for the companyId field existence check.
const _companyIdCheck = z.string().min(1);
void _companyIdCheck; // prevent unused-import lint noise
