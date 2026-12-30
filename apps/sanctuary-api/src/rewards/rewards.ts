import type { RewardsBalance } from '@repo/core/api/v1/contract';
import type { DbClient } from '../core/dbPort';

interface BalanceRow {
  balance: number;
  total_earned: number;
  total_spent: number;
  daily_count: number;
}

export async function readRewardsBalance(
  db: DbClient,
  accountId: string,
): Promise<RewardsBalance | null> {
  const res = await db.query<BalanceRow>(
    `SELECT balance, total_earned, total_spent, daily_count
     FROM public.user_energy_balances
     WHERE user_id = $1
     LIMIT 1`,
    [accountId],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    balance: Number(row.balance ?? 0),
    totalEarned: Number(row.total_earned ?? 0),
    totalSpent: Number(row.total_spent ?? 0),
    dailyCount: Number(row.daily_count ?? 0),
  };
}
