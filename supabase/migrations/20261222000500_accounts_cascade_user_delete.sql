-- Deleting a user left their public.accounts row behind: the MakerKit schema
-- creates the account from an auth.users trigger but never links the two, so
-- the profile (name, email) outlived the user and blocked re-creating a user
-- with the same email (accounts_email_key). Remove profiles whose user no
-- longer exists, then cascade user deletion to the account.
delete from public.accounts a
where not exists (select 1 from auth.users u where u.id = a.id);

alter table public.accounts
    add constraint accounts_id_fkey foreign key (id) references auth.users (id) on delete cascade;
