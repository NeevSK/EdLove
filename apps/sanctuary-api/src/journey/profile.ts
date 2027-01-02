// journey.profile: a person's own profile, the links on it, and the card others see. Spec:
// ontology/api/journey/profile.tsp. Card: docs/architecture/domains/journey/profile.md. Before
// 6 Nov the screens called profile.getUserProfile, updateProfile, getSocialLinks,
// upsertSocialLink and deleteSocialLink. Everything runs as the account under RLS (migration
// 20270102060000); someone else's card comes only through profile_card, which shows it when they
// share a school and keep their profile public, and never their phone, NIC or index number.
import { ORPCError } from '@orpc/server';
import {
  MyProfile,
  PersonCard,
  type ProfileCardInput,
  ProfileLinks,
  ProfileLinkView,
  type ProfileRemoveLinkInput,
  type ProfileSetLinkInput,
  type ProfileUpdateInput,
} from '@repo/core/api/v1/generated/journey.profile';
import type { DbClient } from '../core/dbPort';

interface UserRow {
  id: string;
  display_name: string | null;
  full_name: string;
  first_name: string | null;
  last_name: string | null;
  username: string | null;
  avatar_url: string | null;
  bio: string | null;
  capacity_label: string | null;
  public_profile: boolean | null;
  experience_years: number | null;
  subjects_taught: string[] | null;
  qualifications: string[] | null;
  phone: string | null;
  index_number: string | null;
  nic_number: string | null;
  profile_completed: boolean | null;
  created_at: Date;
  deleted_at: Date | null;
}

interface LinkRow {
  id: string;
  user_id: string;
  platform: string;
  url: string;
  is_public: boolean;
  order_index: number;
  created_at: Date;
}

const USER_COLUMNS = `id::text, display_name, full_name, first_name, last_name, username, avatar_url, bio, capacity_label,
    public_profile, experience_years, subjects_taught, qualifications, phone, index_number, nic_number,
    profile_completed, created_at, deleted_at`;
const LINK_COLUMNS = 'id::text, user_id::text, platform, url, is_public, order_index, created_at';

const toMine = (r: UserRow) =>
  MyProfile.parse({
    id: r.id,
    displayName: r.display_name ?? r.full_name,
    state: r.deleted_at ? 'ended' : 'active',
    validFrom: r.created_at.toISOString(),
    fullName: r.full_name,
    firstName: r.first_name,
    lastName: r.last_name,
    username: r.username,
    avatarUrl: r.avatar_url,
    bio: r.bio,
    roleLabel: r.capacity_label,
    publicProfile: r.public_profile ?? true,
    experienceYears: r.experience_years,
    subjectsTaught: r.subjects_taught ?? [],
    qualifications: r.qualifications ?? [],
    phone: r.phone,
    indexNumber: r.index_number,
    nicNumber: r.nic_number,
    profileCompleted: Boolean(r.profile_completed),
  });

const toLink = (r: LinkRow) =>
  ProfileLinkView.parse({
    id: r.id,
    ownerId: r.user_id,
    linkUrl: r.url,
    state: 'published',
    validFrom: r.created_at.toISOString(),
    platform: r.platform,
    isPublic: r.is_public,
    position: r.order_index,
  });

/** A web address, or BAD_LINK. */
function webAddress(url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ORPCError('BAD_LINK');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new ORPCError('BAD_LINK');
  return parsed.toString();
}

async function readMine(db: DbClient) {
  const row = await db.query<UserRow>(`select ${USER_COLUMNS} from public.users where id = public.get_my_id()`);
  const found = row.rows[0];
  // The signed-in account always has its row; without one the request is not the caller's.
  if (!found) throw new ORPCError('UNAUTHORIZED');
  return found;
}

/** journey.profile.me: the caller's own profile. */
export async function myProfile(db: DbClient) {
  return toMine(await readMine(db));
}

/** journey.profile.card: someone's card, as far as they show it. */
export async function personCard(db: DbClient, input: ProfileCardInput) {
  const card = await db.query<{
    id: string;
    display_name: string;
    username: string | null;
    avatar_url: string | null;
    bio: string | null;
    capacity_label: string | null;
    experience_years: number | null;
    subjects_taught: string[] | null;
    qualifications: string[] | null;
  }>(
    `select id::text, display_name, username, avatar_url, bio, capacity_label, experience_years, subjects_taught,
            qualifications
       from public.profile_card($1)`,
    [input.personId],
  );
  const found = card.rows[0];
  if (!found) throw new ORPCError('NOT_FOUND', { message: 'Profile not found.' });
  const links = await db.query<LinkRow>(`select ${LINK_COLUMNS} from public.profile_card_links($1)`, [input.personId]);
  return PersonCard.parse({
    id: found.id,
    displayName: found.display_name,
    username: found.username,
    avatarUrl: found.avatar_url,
    bio: found.bio,
    roleLabel: found.capacity_label,
    experienceYears: found.experience_years,
    subjectsTaught: found.subjects_taught ?? [],
    qualifications: found.qualifications ?? [],
    links: links.rows.map(toLink),
  });
}

/** journey.profile.update: the caller changes their own profile. */
export async function updateProfile(db: DbClient, input: ProfileUpdateInput) {
  const avatar = input.avatarUrl ? webAddress(input.avatarUrl) : input.avatarUrl;
  const sets: string[] = [];
  const values: unknown[] = [];
  const put = (column: string, value: unknown) => {
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  };
  // The old server kept full_name and display_name the same; so does this.
  if (input.displayName !== undefined) {
    put('display_name', input.displayName);
    put('full_name', input.displayName);
  }
  if (input.firstName !== undefined) put('first_name', input.firstName);
  if (input.lastName !== undefined) put('last_name', input.lastName);
  if (input.username !== undefined) put('username', input.username);
  if (avatar !== undefined) put('avatar_url', avatar);
  if (input.bio !== undefined) put('bio', input.bio);
  if (input.roleLabel !== undefined) put('capacity_label', input.roleLabel);
  if (input.publicProfile !== undefined) put('public_profile', input.publicProfile);
  if (input.experienceYears !== undefined) put('experience_years', input.experienceYears);
  if (input.subjectsTaught !== undefined) put('subjects_taught', input.subjectsTaught);
  if (input.qualifications !== undefined) put('qualifications', input.qualifications);
  if (input.phone !== undefined) put('phone', input.phone);
  if (input.indexNumber !== undefined) put('index_number', input.indexNumber);
  if (input.nicNumber !== undefined) put('nic_number', input.nicNumber);
  if (sets.length === 0) return myProfile(db);
  await db.query('savepoint profile_update');
  try {
    const done = await db.query<UserRow>(
      `update public.users set ${sets.join(', ')}, updated_at = now() where id = public.get_my_id() returning ${USER_COLUMNS}`,
      values,
    );
    await db.query('release savepoint profile_update');
    const row = done.rows[0];
    if (!row) throw new ORPCError('UNAUTHORIZED');
    return toMine(row);
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      await db.query('rollback to savepoint profile_update');
      throw new ORPCError('USERNAME_TAKEN');
    }
    throw error;
  }
}

async function myLinks(db: DbClient) {
  const rows = await db.query<LinkRow>(
    `select ${LINK_COLUMNS} from public.user_social_links where user_id = public.get_my_id()
      order by order_index, created_at, id`,
  );
  return rows.rows;
}

/** journey.profile.links: the links on the caller's profile. */
export async function listLinks(db: DbClient) {
  return ProfileLinks.parse({ items: (await myLinks(db)).map(toLink) });
}

/** journey.profile.setLink: one link per platform; setting it again changes it. */
export async function setLink(db: DbClient, input: ProfileSetLinkInput) {
  const url = webAddress(input.url);
  const platform = input.platform.toLowerCase();
  const existing = await db.query<{ id: string }>(
    `select id::text from public.user_social_links where user_id = public.get_my_id() and platform = $1
      order by updated_at desc, id for update`,
    [platform],
  );
  const id = existing.rows[0]?.id;
  const row = id
    ? await db.query<LinkRow>(
        `update public.user_social_links
            set url = $2, is_public = coalesce($3, is_public),
                privacy_level = case when coalesce($3, is_public) then 'public' else 'private' end,
                order_index = coalesce($4, order_index), updated_at = now()
          where id = $1
          returning ${LINK_COLUMNS}`,
        [id, url, input.isPublic ?? null, input.position ?? null],
      )
    : await db.query<LinkRow>(
        `insert into public.user_social_links (user_id, platform, url, is_public, privacy_level, order_index)
         values (public.get_my_id(), $1, $2, $3, case when $3 then 'public' else 'private' end,
                 coalesce($4, (select coalesce(max(order_index) + 1, 0) from public.user_social_links where user_id = public.get_my_id())))
         returning ${LINK_COLUMNS}`,
        [platform, url, input.isPublic ?? true, input.position ?? null],
      );
  const found = row.rows[0];
  if (!found) throw new ORPCError('SERVICE_UNAVAILABLE');
  return toLink(found);
}

/** journey.profile.removeLink: takes one of the caller's links off; it is forgotten. */
export async function removeLink(db: DbClient, input: ProfileRemoveLinkInput) {
  const done = await db.query('delete from public.user_social_links where id = $1 and user_id = public.get_my_id()', [
    input.linkId,
  ]);
  if (done.rowCount === 0) throw new ORPCError('NOT_FOUND', { message: 'Link not found.' });
  return ProfileLinks.parse({ items: (await myLinks(db)).map(toLink) });
}
