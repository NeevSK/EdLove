import { describe, expect, it, vi } from 'vitest';
import { listAgentMemory } from '../agents/agents';
import { listCommunityGroups } from '../community/community';
import { capabilityTag } from '../conformance/evidence';
import type { DbClient } from '../core/dbPort';
import { listSchoolEvents } from '../events/events';
import { listFamilyLinks } from '../family/family';
import { readJourneyRecord } from '../journey/journey';
import { listClassrooms } from '../learning/learning';
import { readRewardsBalance } from '../rewards/rewards';
import { listMoodLogs, logMood } from '../wellbeing/wellbeing';

const ACCOUNT_ID = '00000000-0000-8000-8000-000000000001';
const SCHOOL_ID = '00000000-0000-4000-8000-000000000010';
const IDEMP_KEY = '00000000-0000-4000-8000-000000000099';

describe('admitted v1 domain slices', () => {
  it(`lists and logs mood entries idempotently ${capabilityTag('wellbeing.mood.list', 'wellbeing.mood.log')}`, async () => {
    const row = {
      id: '00000000-0000-4000-8000-000000000021',
      mood_score: 7,
      mood: 'calm',
      note: 'steady morning',
      created_at: '2026-12-30T08:00:00.000Z',
    };
    const listQuery = vi.fn().mockResolvedValueOnce({ rows: [row] });
    const listed = await listMoodLogs({ query: listQuery } as unknown as DbClient, ACCOUNT_ID, {
      limit: 10,
    });
    expect(listed.items[0]?.moodScore).toBe(7);

    const logQuery = vi.fn().mockResolvedValueOnce({ rows: [row] });
    const replayed = await logMood({ query: logQuery } as unknown as DbClient, ACCOUNT_ID, {
      moodScore: 7,
      mood: 'calm',
      idempotencyKey: IDEMP_KEY,
    });
    expect(replayed.id).toBe(row.id);
    expect(logQuery).toHaveBeenCalledTimes(1);
  });

  it(`lists teacher classrooms scoped by account and optional school ${capabilityTag('learning.classrooms.list')}`, async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [
        {
          id: '00000000-0000-4000-8000-000000000022',
          school_id: SCHOOL_ID,
          teacher_id: ACCOUNT_ID,
          name: 'Grade 10 Physics',
          handle: 'g10-physics',
          subject: 'physics',
          description: null,
        },
      ],
    });
    const res = await listClassrooms({ query } as unknown as DbClient, ACCOUNT_ID, {
      schoolId: SCHOOL_ID,
      limit: 20,
    });
    expect(res.items[0]?.name).toBe('Grade 10 Physics');
    expect(query.mock.calls[0]?.[1]).toEqual([ACCOUNT_ID, SCHOOL_ID, 20]);
  });

  it(`lists school events ${capabilityTag('ops.events.list')}`, async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [
        {
          id: '00000000-0000-4000-8000-000000000023',
          school_id: SCHOOL_ID,
          title: 'Science Fair',
          description: null,
          start_date: '2027-01-15T09:00:00.000Z',
          type: 'general',
        },
      ],
    });
    const res = await listSchoolEvents({ query } as unknown as DbClient, ACCOUNT_ID, {
      schoolId: SCHOOL_ID,
      limit: 10,
    });
    expect(res.items[0]).toMatchObject({ title: 'Science Fair', date: '2027-01-15T09:00:00.000Z', requiresRsvp: false });
    expect(String(query.mock.calls[0]?.[0])).toContain('public.calendar_events');
    // No school, no events: platform-wide events are kept nowhere.
    expect((await listSchoolEvents({ query } as unknown as DbClient, ACCOUNT_ID, { limit: 10 })).items).toEqual([]);
  });

  it(`lists family guardian relationships for caller ${capabilityTag('family.access.list')}`, async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [
        {
          id: '00000000-0000-4000-8000-000000000024',
          student_id: 's1',
          guardian_id: ACCOUNT_ID,
          relationship_type: 'parent',
          verification_status: 'verified',
          created_at: '2026-12-01T00:00:00.000Z',
          other_name: 'Nimal',
        },
      ],
    });
    const res = await listFamilyLinks({ query } as unknown as DbClient, ACCOUNT_ID);
    expect(res.items[0]?.verificationStatus).toBe('verified');
  });

  it(`lists public or owned community groups ${capabilityTag('community.groups.list')}`, async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [
        {
          id: '00000000-0000-4000-8000-000000000025',
          school_id: SCHOOL_ID,
          name: 'Physics Circle',
          description: null,
          group_type: 'interest',
          join_policy: 'open',
          is_public: true,
        },
      ],
    });
    const res = await listCommunityGroups({ query } as unknown as DbClient, ACCOUNT_ID, {
      limit: 10,
    });
    expect(res.items[0]?.isPublic).toBe(true);
  });

  it(`reads caller journey growth state ${capabilityTag('journey.record.read')}`, async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [
        {
          bhumi_stage: 'ankura',
          banyan_stage: null,
          river_stage: null,
          crystal_tier: null,
          presence_signals: 4,
          nourishing_signals: 2,
          witnessing_signals: 1,
          weaving_signals: 3,
        },
      ],
    });
    const res = await readJourneyRecord({ query } as unknown as DbClient, ACCOUNT_ID);
    expect(res?.bhumiStage).toBe('ankura');
    expect(res?.presenceSignals).toBe(4);
  });

  it(`reads caller rewards balance ${capabilityTag('rewards.ledger.balance')}`, async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [{ balance: 120, total_earned: 200, total_spent: 80, daily_count: 2 }],
    });
    const res = await readRewardsBalance({ query } as unknown as DbClient, ACCOUNT_ID);
    expect(res?.balance).toBe(120);
  });

  it(`lists caller AI memory messages ${capabilityTag('agents.memory.list')}`, async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [
        {
          id: '00000000-0000-4000-8000-000000000026',
          thread_id: 'thread-1',
          role: 'assistant',
          content: 'Hello',
          privacy_mode: 'saved',
          created_at: '2026-12-30T08:00:00.000Z',
        },
      ],
    });
    const res = await listAgentMemory({ query } as unknown as DbClient, ACCOUNT_ID, {
      threadId: 'thread-1',
      limit: 10,
    });
    expect(res.items[0]?.threadId).toBe('thread-1');
  });
});
