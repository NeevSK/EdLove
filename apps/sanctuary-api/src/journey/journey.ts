import type { JourneyGrowthState } from '@repo/core/api/v1/contract';
import type { DbClient } from '../core/dbPort';

interface GrowthRow {
  bhumi_stage: string;
  banyan_stage: string | null;
  river_stage: string | null;
  crystal_tier: string | null;
  presence_signals: number;
  nourishing_signals: number;
  witnessing_signals: number;
  weaving_signals: number;
}

export async function readJourneyRecord(
  db: DbClient,
  accountId: string,
): Promise<JourneyGrowthState | null> {
  const res = await db.query<GrowthRow>(
    `SELECT bhumi_stage, banyan_stage, river_stage, crystal_tier,
            presence_signals, nourishing_signals, witnessing_signals, weaving_signals
     FROM public.user_growth_state
     WHERE user_id = $1
     LIMIT 1`,
    [accountId],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    bhumiStage: row.bhumi_stage,
    banyanStage: row.banyan_stage ?? null,
    riverStage: row.river_stage ?? null,
    crystalTier: row.crystal_tier ?? null,
    presenceSignals: Number(row.presence_signals ?? 0),
    nourishingSignals: Number(row.nourishing_signals ?? 0),
    witnessingSignals: Number(row.witnessing_signals ?? 0),
    weavingSignals: Number(row.weaving_signals ?? 0),
  };
}
