# 0011. SharePoint criticality from audience

Date: 2026-12-22. Status: accepted. Supersedes the role-name mapping described in the original SharePoint connector.

## Context
Criticality decides which QMS users may read a document (ADR 0001). Documents synchronised from SharePoint received a criticality from their permissions. The original mapping looked for the strongest role name present: owner meant high, write meant medium, read meant low. Unknown roles meant low, and roles were matched by substring. The phase 4 independent review showed how this fails. A confidential file shared read-only with two named people was low, so every user could read it. A custom permission level was low. "co-owner" matched "owner" by accident. Criticality was also computed only when a file's content changed, so narrowing the sharing in SharePoint had no effect.

## Options considered
1. Keep role names and make unknown roles high. This is still wrong for the main case: read access for two people is not "low".
2. Derive criticality from who can read the file. Chosen: criticality means "who may read", so the audience in SharePoint is the right input.
3. Mirror SharePoint permissions per user in the QMS. This is exact, but needs identity mapping between Entra ID and Supabase users, which the project does not have.

## Decision
- **Low:** the file is shared with the whole organisation (an `organization` or `anonymous` sharing link, or a grant to a group in `SHAREPOINT_ORG_WIDE_GROUPS`).
- **Medium:** the file is shared with any other group.
- **High:** the file is shared only with named people, or nothing readable comes back.
- Owner grants are ignored, because site owners can read every file. A grant whose shape is not recognised never widens the audience. Group names are compared exactly (trimmed, case-insensitive).
- Criticality is re-derived for every file on every sync, before any other step. If permissions cannot be read, an existing document is raised to high and the file is skipped.
- An invalid `SHAREPOINT_ORG_WIDE_GROUPS` stops the sync instead of falling back to defaults.

## Consequences
- Files that were imported at low under the old mapping are corrected on the next sync, without any change in SharePoint.
- Medium is broad: any group that is not organisation-wide counts. Plants that need finer levels must configure their groups, or wait for option 3.
- The rule depends on Graph returning inherited permissions for each item, which the `/permissions` endpoint does.
