import { db } from '@server/db';
import { optionSelectionSnapshotsTable as snapshots } from '@server/db/schema';
import { and, eq, max } from 'drizzle-orm';
import { chunk } from 'es-toolkit';

export async function storeOptionScores(rows: (typeof snapshots.$inferInsert)[]) {
  await db.transaction(async (tx) => {
    for (const batch of chunk(rows, 200)) {
      await tx.insert(snapshots).values(batch).onConflictDoNothing();
    }
  });
}

export function readLatestOptionScores(expiry: string) {
  const latest = db
    .select({ tradingsymbol: snapshots.tradingsymbol, calculatedAt: max(snapshots.calculatedAt).as('latest_at') })
    .from(snapshots)
    .where(eq(snapshots.expiry, expiry))
    .groupBy(snapshots.tradingsymbol)
    .as('latest');
  return db
    .select({ tradingsymbol: snapshots.tradingsymbol, payload: snapshots.payload })
    .from(snapshots)
    .innerJoin(
      latest,
      and(eq(snapshots.tradingsymbol, latest.tradingsymbol), eq(snapshots.calculatedAt, latest.calculatedAt))
    )
    .where(eq(snapshots.expiry, expiry));
}
