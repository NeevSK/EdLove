// learning.lessons, written top down and carried all the way through.
// Spec: ontology/api/learning/lessons.tsp. Card: docs/architecture/domains/learning/lessons.md.
// Who may is decided once, by the Learning Cedar policies (packages/policies/src/modules/learning/);
// this file does the work under the account's RLS, which also keeps drafts and withdrawn lessons
// from students and principals. A withdrawn lesson (withdrawn_at) and a removed material
// (removed_at) keep their rows.
import { ORPCError } from '@orpc/server';
import {
  type LessonsAddMaterialInput,
  type LessonsGetInput,
  type LessonsListInput,
  type LessonsMaterialsInput,
  type LessonsPublishInput,
  type LessonsRemoveMaterialInput,
  type LessonsUpdateInput,
  type LessonsUpdateMaterialInput,
  type LessonsWithdrawInput,
  type LessonsWriteInput,
  LessonView,
  LessonWithMaterials,
  Lessons,
  Material,
  Materials,
} from '@repo/core/api/v1/generated/learning.lessons';
import { canMove } from '@repo/core/ontology/generated/lifecycles';
import type { DbClient } from '../core/dbPort';
import { decodeNumberCursor, encodeCursor } from '../core/cursor';
import {
  type ClassroomFacts,
  type ClassroomRef,
  type Context,
  classroomCommand,
  classroomQuery,
  type LearningCapability,
} from './classroom';

type Verb =
  | 'write'
  | 'update'
  | 'publish'
  | 'withdraw'
  | 'list'
  | 'get'
  | 'materials'
  | 'addMaterial'
  | 'updateMaterial'
  | 'removeMaterial';

export const lessonsCapability = (verb: Verb): LearningCapability => `Learning::lessons.${verb}`;

const PAGE = 50;

interface LessonRow {
  id: string;
  classroom_id: string;
  title: string;
  content: string | null;
  order_index: number;
  published_at: Date | null;
  withdrawn_at: Date | null;
  created_at: Date;
}

const LESSON_SELECT = `select l.id::text, l.classroom_id::text, l.title, l.content, l.order_index,
    l.published_at, l.withdrawn_at, l.created_at
  from public.lessons l`;

export function lessonState(row: Pick<LessonRow, 'published_at' | 'withdrawn_at'>) {
  if (row.withdrawn_at) return 'ended' as const;
  return row.published_at ? ('published' as const) : ('draft' as const);
}

export function toLesson(row: LessonRow): LessonView {
  return LessonView.parse({
    id: row.id,
    title: row.title,
    classroomId: row.classroom_id,
    content: row.content,
    state: lessonState(row),
    validFrom: row.created_at.toISOString(),
    position: row.order_index,
    publishedAt: row.published_at?.toISOString() ?? null,
    validTo: row.withdrawn_at?.toISOString() ?? null,
  });
}

interface MaterialRow {
  id: string;
  classroom_id: string;
  lesson_id: string | null;
  title: string;
  type: string;
  url: string | null;
  content: string | null;
  is_pinned: boolean;
  created_at: Date;
  removed_at: Date | null;
}

const MATERIAL_SELECT = `select m.id::text, m.classroom_id::text, m.lesson_id::text, m.title, m.type,
    m.url, m.content, m.is_pinned, m.created_at, m.removed_at
  from public.lesson_materials m`;

export function toMaterial(row: MaterialRow): Material {
  return Material.parse({
    id: row.id,
    classroomId: row.classroom_id,
    lessonId: row.lesson_id,
    title: row.title,
    kind: row.type,
    url: row.url,
    content: row.content,
    pinned: row.is_pinned,
    validFrom: row.created_at.toISOString(),
    validTo: row.removed_at?.toISOString() ?? null,
  });
}

/** A link and a PDF need an address; a note needs its words. */
export function materialComplete(kind: string, url: string | null, content: string | null): boolean {
  return kind === 'note' ? Boolean(content?.trim()) : Boolean(url?.trim());
}

async function readLesson(db: DbClient, lessonId: string): Promise<LessonView> {
  const row = (await db.query<LessonRow>(`${LESSON_SELECT} where l.id = $1::uuid`, [lessonId])).rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toLesson(row);
}

async function readMaterial(db: DbClient, materialId: string): Promise<Material> {
  const row = (await db.query<MaterialRow>(`${MATERIAL_SELECT} where m.id = $1::uuid`, [materialId]))
    .rows[0];
  if (!row) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toMaterial(row);
}

/** The lesson under lock, as the teacher sees it. Out of sight reads as not allowed. */
async function lockLesson(db: DbClient, lessonId: string) {
  const row = (
    await db.query<Pick<LessonRow, 'published_at' | 'withdrawn_at'>>(
      'select published_at, withdrawn_at from public.lessons where id = $1::uuid for update',
      [lessonId],
    )
  ).rows[0];
  if (!row) throw new ORPCError('FORBIDDEN');
  return row;
}

function command<T>(
  context: Context,
  signal: AbortSignal,
  verb: Verb,
  input: { bondId: string; idempotencyKey: string },
  ref: ClassroomRef,
  payload: Record<string, unknown>,
  mutate: (client: DbClient, facts: ClassroomFacts) => Promise<T>,
  facts: ClassroomFacts = {},
) {
  return classroomCommand(context, signal, {
    capability: lessonsCapability(verb),
    bondId: input.bondId,
    key: input.idempotencyKey,
    ref,
    facts,
    payload: payload as never,
    mutate: (client) => mutate(client, facts) as never,
  });
}

/** learning.lessons.write: a draft lesson, placed after the classroom's last unless told. */
export async function writeLesson(context: Context, input: LessonsWriteInput, signal: AbortSignal) {
  const { bondId, idempotencyKey, ...fields } = input;
  const result = await command(
    context,
    signal,
    'write',
    input,
    { classroomId: fields.classroomId },
    fields,
    async (client, facts) => {
      if (facts.archived) throw new ORPCError('CLASSROOM_CLOSED');
      const made = await client.query<{ id: string }>(
        `insert into public.lessons (classroom_id, title, content, order_index)
         values ($1::uuid, $2, $3, coalesce($4,
           (select coalesce(max(order_index) + 1, 0) from public.lessons where classroom_id = $1::uuid)))
         returning id::text`,
        [fields.classroomId, fields.title, fields.content ?? null, fields.position ?? null],
      );
      const id = made.rows[0]?.id;
      if (!id) throw new ORPCError('FORBIDDEN');
      return readLesson(client, id);
    },
  );
  return LessonView.parse(result);
}

/** learning.lessons.update: the fields named change; null clears the content. */
export async function updateLesson(context: Context, input: LessonsUpdateInput, signal: AbortSignal) {
  const { bondId, idempotencyKey, lessonId, ...fields } = input;
  const result = await command(context, signal, 'update', input, { lessonId }, { lessonId, ...fields }, async (client) => {
    const row = await lockLesson(client, lessonId);
    if (row.withdrawn_at) throw new ORPCError('LESSON_WITHDRAWN');
    const set: [string, unknown][] = [];
    for (const [field, column] of [
      ['title', 'title'],
      ['content', 'content'],
      ['position', 'order_index'],
    ] as const)
      if (fields[field] !== undefined) set.push([column, fields[field]]);
    if (set.length)
      await client.query(
        `update public.lessons set ${set.map(([column], i) => `${column} = $${i + 2}`).join(', ')},
                updated_at = now()
          where id = $1::uuid`,
        [lessonId, ...set.map(([, value]) => value)],
      );
    return readLesson(client, lessonId);
  });
  return LessonView.parse(result);
}

/** learning.lessons.publish: students can see it. Publishing it again changes nothing. */
export async function publishLesson(context: Context, input: LessonsPublishInput, signal: AbortSignal) {
  const { lessonId } = input;
  const result = await command(context, signal, 'publish', input, { lessonId }, { lessonId }, async (client) => {
    const row = await lockLesson(client, lessonId);
    if (row.withdrawn_at) throw new ORPCError('LESSON_WITHDRAWN');
    if (!row.published_at) {
      if (canMove('Lesson', 'lesson.publish', 'draft') !== 'published')
        throw new ORPCError('SERVICE_UNAVAILABLE');
      await client.query(
        'update public.lessons set published_at = now(), updated_at = now() where id = $1::uuid',
        [lessonId],
      );
    }
    return readLesson(client, lessonId);
  });
  return LessonView.parse(result);
}

/** learning.lessons.withdraw: the lesson ends, draft or published; its row is kept. */
export async function withdrawLesson(context: Context, input: LessonsWithdrawInput, signal: AbortSignal) {
  const { lessonId } = input;
  const result = await command(context, signal, 'withdraw', input, { lessonId }, { lessonId }, async (client) => {
    const row = await lockLesson(client, lessonId);
    if (!row.withdrawn_at) {
      if (canMove('Lesson', 'lesson.withdraw', lessonState(row)) !== 'ended')
        throw new ORPCError('SERVICE_UNAVAILABLE');
      await client.query(
        `update public.lessons set withdrawn_at = now(), withdrawn_by = $2::uuid, updated_at = now()
          where id = $1::uuid`,
        [lessonId, context.identity.accountId],
      );
    }
    return readLesson(client, lessonId);
  });
  return LessonView.parse(result);
}

/** learning.lessons.list: the classroom's lessons in order; RLS leaves others published ones. */
export async function listLessons(context: Context, input: LessonsListInput, signal: AbortSignal): Promise<Lessons> {
  const after = decodeNumberCursor(input.cursor);
  const limit = input.limit ?? PAGE;
  return classroomQuery(context, signal, {
    capability: lessonsCapability('list'),
    bondId: input.bondId,
    ref: { classroomId: input.classroomId },
    read: async (db, scope) => {
      const withdrawn = scope.capacity === 'teacher' && (input.withWithdrawn ?? false);
      const rows = await db.query<LessonRow>(
        `${LESSON_SELECT}
          where l.classroom_id = $1::uuid and ($2::boolean or l.withdrawn_at is null)
            and ($3::int is null or (l.order_index, l.id) > ($3::int, $4::uuid))
          order by l.order_index, l.id
          limit $5`,
        [input.classroomId, withdrawn, after?.[0] ?? null, after?.[1] ?? null, limit + 1],
      );
      const page = rows.rows.slice(0, limit);
      const last = page.at(-1);
      return Lessons.parse({
        items: page.map(toLesson),
        nextCursor: rows.rows.length > limit && last ? encodeCursor(last.order_index, last.id) : null,
      });
    },
  });
}

/** learning.lessons.get: one lesson and its standing materials. */
export async function getLesson(context: Context, input: LessonsGetInput, signal: AbortSignal) {
  return classroomQuery(context, signal, {
    capability: lessonsCapability('get'),
    bondId: input.bondId,
    ref: { lessonId: input.lessonId },
    read: async (db) => {
      const row = (await db.query<LessonRow>(`${LESSON_SELECT} where l.id = $1::uuid`, [input.lessonId]))
        .rows[0];
      // A draft or withdrawn lesson is out of sight to students and principals.
      if (!row) throw new ORPCError('NOT_FOUND');
      const materials = await db.query<MaterialRow>(
        `${MATERIAL_SELECT} where m.lesson_id = $1::uuid and m.removed_at is null
          order by m.is_pinned desc, m.created_at desc, m.id`,
        [input.lessonId],
      );
      return LessonWithMaterials.parse({ lesson: toLesson(row), materials: materials.rows.map(toMaterial) });
    },
  });
}

/** learning.lessons.materials: the classroom's own materials and those on lessons in sight. */
export async function listMaterials(context: Context, input: LessonsMaterialsInput, signal: AbortSignal) {
  return classroomQuery(context, signal, {
    capability: lessonsCapability('materials'),
    bondId: input.bondId,
    ref: { classroomId: input.classroomId },
    read: async (db) => {
      const rows = await db.query<MaterialRow>(
        `${MATERIAL_SELECT}
          left join public.lessons l on l.id = m.lesson_id
          where m.classroom_id = $1::uuid and m.removed_at is null
            and (m.lesson_id is null or (l.id is not null and l.withdrawn_at is null))
          order by m.is_pinned desc, m.created_at desc, m.id`,
        [input.classroomId],
      );
      return Materials.parse({ items: rows.rows.map(toMaterial) });
    },
  });
}

/** learning.lessons.addMaterial: on a lesson that stands, or on the classroom itself. */
export async function addMaterial(context: Context, input: LessonsAddMaterialInput, signal: AbortSignal) {
  const { bondId, idempotencyKey, ...fields } = input;
  const result = await command(
    context,
    signal,
    'addMaterial',
    input,
    { classroomId: fields.classroomId },
    fields,
    async (client, facts) => {
      if (facts.archived) throw new ORPCError('CLASSROOM_CLOSED');
      if (!materialComplete(fields.kind, fields.url ?? null, fields.content ?? null))
        throw new ORPCError('MATERIAL_INCOMPLETE');
      if (fields.lessonId) {
        const lesson = (
          await client.query<{ withdrawn_at: Date | null }>(
            `select withdrawn_at from public.lessons
              where id = $1::uuid and classroom_id = $2::uuid for share`,
            [fields.lessonId, fields.classroomId],
          )
        ).rows[0];
        if (!lesson) throw new ORPCError('NOT_FOUND');
        if (lesson.withdrawn_at) throw new ORPCError('LESSON_WITHDRAWN');
      }
      const made = await client.query<{ id: string }>(
        `insert into public.lesson_materials (classroom_id, lesson_id, title, type, url, content, is_pinned)
         values ($1::uuid, $2::uuid, $3, $4, $5, $6, $7)
         returning id::text`,
        [
          fields.classroomId,
          fields.lessonId ?? null,
          fields.title,
          fields.kind,
          fields.url ?? null,
          fields.content ?? null,
          fields.pinned ?? false,
        ],
      );
      const id = made.rows[0]?.id;
      if (!id) throw new ORPCError('FORBIDDEN');
      return readMaterial(client, id);
    },
  );
  return Material.parse(result);
}

/** learning.lessons.updateMaterial: the fields named change, and it must still be complete. */
export async function updateMaterial(
  context: Context,
  input: LessonsUpdateMaterialInput,
  signal: AbortSignal,
) {
  const { bondId, idempotencyKey, materialId, ...fields } = input;
  const result = await command(
    context,
    signal,
    'updateMaterial',
    input,
    { materialId },
    { materialId, ...fields },
    async (client) => {
      const row = (
        await client.query<MaterialRow>(`${MATERIAL_SELECT} where m.id = $1::uuid for update`, [materialId])
      ).rows[0];
      if (!row) throw new ORPCError('FORBIDDEN');
      if (row.removed_at) throw new ORPCError('MATERIAL_REMOVED');
      const url = fields.url === undefined ? row.url : fields.url;
      const content = fields.content === undefined ? row.content : fields.content;
      if (!materialComplete(row.type, url, content)) throw new ORPCError('MATERIAL_INCOMPLETE');
      await client.query(
        `update public.lesson_materials
            set title = coalesce($2, title), url = $3, content = $4,
                is_pinned = coalesce($5, is_pinned), updated_at = now()
          where id = $1::uuid`,
        [materialId, fields.title ?? null, url, content, fields.pinned ?? null],
      );
      return readMaterial(client, materialId);
    },
  );
  return Material.parse(result);
}

/** learning.lessons.removeMaterial: it ends, kept with who removed it. */
export async function removeMaterial(
  context: Context,
  input: LessonsRemoveMaterialInput,
  signal: AbortSignal,
) {
  const { materialId } = input;
  const result = await command(context, signal, 'removeMaterial', input, { materialId }, { materialId }, async (client) => {
    const row = (
      await client.query<{ removed_at: Date | null }>(
        'select removed_at from public.lesson_materials where id = $1::uuid for update',
        [materialId],
      )
    ).rows[0];
    if (!row) throw new ORPCError('FORBIDDEN');
    if (!row.removed_at)
      await client.query(
        `update public.lesson_materials set removed_at = now(), removed_by = $2::uuid, updated_at = now()
          where id = $1::uuid`,
        [materialId, context.identity.accountId],
      );
    return readMaterial(client, materialId);
  });
  return Material.parse(result);
}
