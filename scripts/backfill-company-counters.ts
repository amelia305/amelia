/**
 * Idempotent backfill: compute and write `counters` onto every company doc.
 *
 * Safe to run multiple times — uses `set(..., { merge: true })` so no other
 * fields are overwritten. Required deploy gate before phase-3-T1 ships
 * (ADR-006).
 *
 * Usage:
 *   FIREBASE_PROJECT_ID=... FIREBASE_CLIENT_EMAIL=... FIREBASE_PRIVATE_KEY=... \
 *   npx tsx scripts/backfill-company-counters.ts
 */
import 'dotenv/config';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

const projectId = process.env['FIREBASE_PROJECT_ID'];
const clientEmail = process.env['FIREBASE_CLIENT_EMAIL'];
const rawKey = process.env['FIREBASE_PRIVATE_KEY'];

if (!projectId || !clientEmail || !rawKey) {
  console.error('Missing required Firebase env vars. Copy .env.example to .env and fill in values.');
  process.exit(1);
}

const privateKey = rawKey.replace(/\\n/g, '\n');

const app =
  getApps().length > 0
    ? getApps()[0]!
    : initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) });

const db = getFirestore(app);

async function backfillCompany(companyId: string): Promise<{
  tokensCreated: number;
  employeesActive: number;
  employeesCompleted: number;
}> {
  // Fetch employees with only the fields needed — no full PII read.
  const employeeSnap = await db
    .collection('companies')
    .doc(companyId)
    .collection('employees')
    .select('archived', 'latestAssessmentId', 'latestExcludedReason')
    .get();

  let employeesActive = 0;
  let employeesCompleted = 0;

  for (const doc of employeeSnap.docs) {
    const data = doc.data();
    const archived = data['archived'] === true;
    if (!archived) employeesActive++;
    const hasCompletion =
      typeof data['latestAssessmentId'] === 'string' ||
      typeof data['latestExcludedReason'] === 'string';
    // Archived employees leave both numerator and denominator (Decision #3),
    // mirroring archiveEmployee's live decrement of employeesCompleted.
    if (!archived && hasCompletion) employeesCompleted++;
  }

  // Count tokens via aggregation — no document reads.
  const tokenCountSnap = await db
    .collection('tokens')
    .where('companyId', '==', companyId)
    .count()
    .get();

  const tokensCreated = tokenCountSnap.data().count;

  return { tokensCreated, employeesActive, employeesCompleted };
}

async function main(): Promise<void> {
  const companiesSnap = await db.collection('companies').get();
  const now = Timestamp.now();

  console.log(`Found ${companiesSnap.docs.length} company doc(s). Starting backfill…`);

  let succeeded = 0;
  let failed = 0;

  for (const companyDoc of companiesSnap.docs) {
    const companyId = companyDoc.id;
    try {
      const counters = await backfillCompany(companyId);
      await db
        .collection('companies')
        .doc(companyId)
        .set(
          {
            counters: {
              tokensCreated: counters.tokensCreated,
              employeesActive: counters.employeesActive,
              employeesCompleted: counters.employeesCompleted,
              updatedAt: now,
            },
          },
          { merge: true }
        );
      console.log(
        `  [OK] ${companyId} — active=${counters.employeesActive} completed=${counters.employeesCompleted} tokens=${counters.tokensCreated}`
      );
      succeeded++;
    } catch (err) {
      console.error(
        `  [FAIL] ${companyId} — ${err instanceof Error ? err.message : String(err)}`
      );
      failed++;
    }
  }

  console.log(`\nBackfill complete. ${succeeded} succeeded, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error('Backfill failed:', e instanceof Error ? e.message : e);
  process.exit(1);
});
