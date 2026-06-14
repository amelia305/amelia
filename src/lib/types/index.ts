import { z } from 'zod';

// ─── Roles ────────────────────────────────────────────────────────────────────

export const UserRoleSchema = z.enum(['superadmin', 'socio', 'adminEmpresa']);
export type UserRole = z.infer<typeof UserRoleSchema>;

/** The three employee roles that map 1:1 to questionnaire profiles. */
export const ROLES = ['executive', 'middleManagement', 'operational'] as const;
export type Role = (typeof ROLES)[number];

export const RoleSchema = z.enum(ROLES);

export type TokenStatus = 'pending' | 'inProgress' | 'completed' | 'expired';

// ─── Locals ───────────────────────────────────────────────────────────────────

/** Populated into event.locals by hooks.server.ts after ID token verification. */
export interface LocalsUser {
  uid: string;
  email: string | null;
  role: UserRole;
  /** Present for partner role. By convention partnerUid === uid. */
  partnerUid?: string;
  /** Present for companyAdmin role. */
  companyIds?: string[];
}

// ─── Instrument ───────────────────────────────────────────────────────────────

export interface Question {
  /** e.g. "executive-p1-q3" */
  readonly id: string;
  readonly pillar: 1 | 2 | 3 | 4 | 5 | 6;
  readonly text: string;
  /** If true, invert score: 6 - value before summing. */
  readonly reverse: boolean;
}

export const QuestionSchema = z.object({
  id: z.string(),
  pillar: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
    z.literal(6),
  ]),
  text: z.string().min(1),
  reverse: z.boolean(),
});

// ─── Answers ──────────────────────────────────────────────────────────────────

export interface Answer {
  readonly questionId: string;
  readonly value: 1 | 2 | 3 | 4 | 5;
}

export const AnswerSchema = z.object({
  questionId: z.string(),
  value: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
  ]),
});

/** Zod schema for the hidden JSON input carrying all 42 answers. */
export const SubmitFormSchema = z.object({
  answers: z.array(AnswerSchema).length(42),
});

// ─── Token ────────────────────────────────────────────────────────────────────

export interface Token {
  readonly companyId: string;
  readonly employeeId: string;
  readonly role: Role;
  readonly status: TokenStatus;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly consumedAt?: Date;
  readonly partialAnswers?: ReadonlyArray<Answer>;
}

/** Zod schema for token document data read from Firestore (Timestamps are plain objects at boundary). */
export const TokenSchema = z.object({
  companyId: z.string(),
  employeeId: z.string(),
  role: RoleSchema,
  status: z.enum(['pending', 'inProgress', 'completed', 'expired']),
  createdAt: z.unknown(),
  expiresAt: z.unknown(),
  consumedAt: z.unknown().optional(),
  partialAnswers: z.array(AnswerSchema).optional(),
});

// ─── Antigüedad exclusion threshold (ADR-004) ──────────────────────────────────

/** Tenure strictly below this many months excludes an employee from the instrument. */
export const TENURE_EXCLUSION_THRESHOLD_MONTHS = 3;

/** True when an employee's tenure is too short to take the instrument (ADR-004). */
export function isExcludedTenure(tenureMonths: number): boolean {
  return tenureMonths < TENURE_EXCLUSION_THRESHOLD_MONTHS;
}

// ─── Assessment ───────────────────────────────────────────────────────────────

export interface Assessment {
  readonly employeeId: string;
  readonly role: Role;
  readonly answers: ReadonlyArray<Answer>;
  readonly scoresByPillar: Readonly<Record<`p${1 | 2 | 3 | 4 | 5 | 6}`, number>> | null;
  readonly isme: number | null;
  readonly completedAt: Date;
  readonly instrumentVersion: number;
  readonly excludedFromStats: boolean;
  readonly excludedReason: 'insufficient_tenure' | null;
  readonly excludedTenureMonths: number | null;
}

export const ScoresByPillarSchema = z.object({
  p1: z.number(),
  p2: z.number(),
  p3: z.number(),
  p4: z.number(),
  p5: z.number(),
  p6: z.number(),
});

export const AssessmentSchema = z.object({
  employeeId: z.string(),
  role: RoleSchema,
  answers: z.array(AnswerSchema),
  scoresByPillar: ScoresByPillarSchema.nullable(),
  isme: z.number().nullable(),
  completedAt: z.any().transform((val) => val.toDate() as Date),
  instrumentVersion: z.number().int().positive(),
  excludedFromStats: z.boolean().default(false),
  excludedReason: z.enum(['insufficient_tenure']).nullable().default(null),
  excludedTenureMonths: z.number().int().nullable().default(null),
});

// ─── Company Stats ────────────────────────────────────────────────────────────

export interface RoleStats {
  readonly avgIsme: number;
  readonly count: number;
}

export interface CompanyStats {
  readonly weightedIsme: number;
  /** Must use Record<Role, ...> — NOT Record<string, ...> (Amendment 3). */
  readonly byRole: Readonly<Record<Role, RoleStats>>;
  readonly updatedAt: Date;
}

export const RoleStatsSchema = z.object({
  avgIsme: z.number(),
  count: z.number().int().nonnegative(),
});

export const CompanyStatsSchema = z.object({
  weightedIsme: z.number(),
  byRole: z.object({
    executive: RoleStatsSchema,
    middleManagement: RoleStatsSchema,
    operational: RoleStatsSchema,
  }),
  updatedAt: z.unknown(),
});

// ─── Employee ─────────────────────────────────────────────────────────────────

export const GenderSchema = z.enum(['male', 'female']);
export type Gender = z.infer<typeof GenderSchema>;

export interface Employee {
  readonly name: string;
  readonly nationalId: string;
  readonly role: Role;
  readonly birthDate: string | null;
  readonly email: string;
  readonly gender: Gender | null;
  readonly tenureMonths: number | null;
  readonly activeToken?: string;
  readonly latestAssessmentId?: string;
  readonly latestIsme?: number | null;
  readonly latestCompletedAt?: Date | null;
  readonly latestExcludedReason?: 'insufficient_tenure' | null;
  readonly createdAt: Date;
  readonly createdBy: string;
  readonly lastInvitationSentAt?: Date | null;
  readonly lastInvitationStatus?: 'sent' | 'failed' | null;
}

export const EmployeeSchema = z.object({
  name: z.string().min(1),
  nationalId: z.string().min(1),
  role: RoleSchema,
  birthDate: z.string().nullable().optional(),
  email: z.string().email(),
  gender: GenderSchema.nullable().optional(),
  tenureMonths: z.number().int().min(0).max(600).nullable().optional(),
  activeToken: z.string().optional(),
  latestAssessmentId: z.string().optional(),
  latestIsme: z.number().nullable().optional(),
  latestCompletedAt: z.unknown().optional(), // Timestamp at Firestore boundary; caller casts to Date | null
  latestExcludedReason: z.enum(['insufficient_tenure']).nullable().optional(),
  createdAt: z.unknown(),
  createdBy: z.string(),
  lastInvitationSentAt: z.unknown().nullable().optional(),
  lastInvitationStatus: z.enum(['sent', 'failed']).nullable().optional(),
});

/** Intake payload — all 3 fields required; sent in a single POST after tenure is collected. */
export interface IntakePayload {
  readonly birthDate: string;
  readonly gender: Gender;
  readonly tenureMonths: number;
}

export const IntakePayloadSchema = z.object({
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  gender: GenderSchema,
  tenureMonths: z.number().int().min(0).max(600),
});

// ─── Company Counters ─────────────────────────────────────────────────────────

export interface CompanyCounters {
  readonly tokensCreated: number;
  readonly employeesActive: number;
  readonly employeesCompleted: number;
  readonly updatedAt: unknown;
}

export const CompanyCountersSchema = z.object({
  tokensCreated: z.number().int().min(0),
  employeesActive: z.number().int().min(0),
  employeesCompleted: z.number().int().min(0),
  updatedAt: z.unknown(),
});

// ─── Company ──────────────────────────────────────────────────────────────────

export interface Company {
  readonly name: string;
  readonly partnerUid: string;
  readonly companyAdminUid: string | null;
  readonly createdAt: Date;
  readonly createdBy: string;
  readonly stats?: CompanyStats;
  readonly counters?: CompanyCounters;
  readonly pendingAdminEmail?: string | null;
}

export const CompanySchema = z.object({
  name: z.string().min(1),
  partnerUid: z.string(),
  companyAdminUid: z.string().nullable(),
  createdAt: z.unknown(),
  createdBy: z.string(),
  stats: CompanyStatsSchema.optional(),
  counters: CompanyCountersSchema.optional(),
  pendingAdminEmail: z.string().email().nullable().optional(),
});

// ─── CSV Batch Upload ─────────────────────────────────────────────────────────

/** Raw CSV row shape before role mapping — matches the four required columns.
 *  Email is validated as a non-empty string only (not as a valid email address)
 *  so that structurally-complete rows with a malformed email still reach
 *  bulkCreateEmployeesFromCsv, where the explicit invalid_email skip fires.
 *  A row missing the email column entirely (empty or absent) is still a parse_error. */
export const CsvRowSchema = z.object({
  nombre: z.string().min(1),
  cedula: z.string().min(1),
  rol: z.string().min(1),
  email: z.string().min(1),
});

export type CsvRow = z.infer<typeof CsvRowSchema>;

/** Result for a single CSV row after ingest processing. */
export type CsvIngestResult =
  | { kind: 'created'; employeeId: string; row: number }
  | { kind: 'skipped'; reason: 'duplicate_cedula' | 'invalid_role' | 'invalid_email' | 'parse_error'; row: number };

// ─── Partner ──────────────────────────────────────────────────────────────────

export interface Partner {
  readonly name: string;
  readonly email: string;
  readonly createdAt: Date;
  readonly createdBy: string;
}

export const PartnerSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  createdAt: z.unknown(),
  createdBy: z.string(),
});

// ─── Admin Invite ─────────────────────────────────────────────────────────────

export type AdminInviteStatus = 'pending' | 'claimed' | 'expired' | 'revoked';

export interface AdminInvite {
  readonly companyId: string;
  readonly companyName: string;
  readonly email: string;
  readonly status: AdminInviteStatus;
  readonly createdAt: unknown;
  readonly expiresAt: unknown;
  readonly createdBy: string;
  readonly claimedAt: unknown | null;
  readonly claimedByUid: string | null;
  readonly lastSentAt: unknown | null;
  readonly lastSendStatus: 'sent' | 'failed' | null;
  readonly sendCount: number;
}

export const AdminInviteSchema = z.object({
  companyId: z.string(),
  companyName: z.string().min(1),
  email: z.string().email(),
  status: z.enum(['pending', 'claimed', 'expired', 'revoked']),
  createdAt: z.unknown(),
  expiresAt: z.unknown(),
  createdBy: z.string(),
  claimedAt: z.unknown().nullable(),
  claimedByUid: z.string().nullable(),
  lastSentAt: z.unknown().nullable(),
  lastSendStatus: z.enum(['sent', 'failed']).nullable(),
  sendCount: z.number().int().min(0),
});

// ─── Audit ────────────────────────────────────────────────────────────────────

// ─── Invite Claim ─────────────────────────────────────────────────────────────

export const ClaimRequestSchema = z.object({
  idToken: z.string().min(1),
  inviteToken: z.string().min(1),
});

export type ClaimRequest = z.infer<typeof ClaimRequestSchema>;

export type ClaimResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'email_mismatch'
        | 'email_unverified'
        | 'expired'
        | 'already_claimed'
        | 'not_found'
        | 'invalid_token';
    };

// ─── Audit ────────────────────────────────────────────────────────────────────

export type AuditAction =
  | 'company.seeded'
  | 'company.created'
  | 'company.renamed'
  | 'adminInvite.created'
  | 'adminInvite.claimed'
  | 'adminInvite.resent'
  | 'employee.created'
  | 'employee.archived'
  | 'token.created'
  | 'token.revoked'
  | 'assessment.submitted'
  | 'assessment.excluded';

export interface AuditEntry {
  readonly action: AuditAction;
  readonly actorUid: string;
  readonly timestamp: Date;
  readonly meta: Readonly<Record<string, unknown>>;
}

export const AuditSchema = z.object({
  action: z.string().min(1),
  actorUid: z.string().min(1),
  timestamp: z.unknown(),
  meta: z.record(z.unknown()),
});
