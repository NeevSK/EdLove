---
title: "Journey · Profile"
status: "admitted"
owner: "Naveen"
created: 2027-01-02
updated: 2027-01-02
author: "Naveen"
scribe: "Claude"
tags: [architecture, domains, journey, profile, card]
---

# Journey · Profile

`journey.profile` owns how a person presents themselves: their profile fields on `public.users`
and the links they put on it (`public.user_social_links`, ontology `ProfileLink`). The person and
their account share the `users` row; the account parts (capacity, school, plan, citizenship,
Thuthimal, deletion) belong to `identity` and `authority`, never to this subdomain.

Spec: `ontology/api/journey/profile.tsp`. Before 6 Nov the screens called
`profile.getUserProfile`, `updateProfile`, `getSocialLinks`, `upsertSocialLink` and
`deleteSocialLink`.

## Facts it owns

- **Profile**: display name (kept equal to full name, as before), first and last name, username,
  avatar, bio, role label in the person's words, whether the profile is public, experience,
  subjects taught, qualifications; and, seen only by the person, phone, index number and NIC.
- **Profile link**: one per platform (website, YouTube, LinkedIn...), shown or not, in order.

## Invariants

1. **Own profile only.** A person changes only their own row, as their own account. The account
   parts are refused whatever the policy (trigger `users_protected_columns_guard`, migration
   `20270102060000_journey_profile.sql`, not applied yet). Live, two permissive update policies
   let a person set their own capacity, school, plan and gifts.
2. **Who sees a card.** Someone else's card shows only when they keep a public profile and both
   hold an active bond with the same school (working default; before 6 Nov any account read
   any profile, metadata included). A card never shows phone, index number, NIC, email or
   metadata. Links show on a card only if marked public.
3. **Links are forgotten when taken off** (`profile_link.remove` deletes the row).

## Commands

- `journey.profile.update`
- `journey.profile.setLink`
- `journey.profile.removeLink`

## Queries

- `journey.profile.me`
- `journey.profile.card`
- `journey.profile.links`

## Not built

- **Profile history** (`getUserProfileHistory`, `getUserProfileAsOf`): `user_profile_versions`
  has row security on and no read policy, so it always returned nothing. Its snapshots hold the
  whole account row, recovery key included; a history for the person needs a filtered reader
  first.
- **Avatar upload** (`uploadAvatar`): the file goes to storage from the device; the profile then
  names it through `update` (`avatarUrl`). The upload door belongs to platform files.
