-- Apply before rollout. Grants are per existing user and are never accepted from clients.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS unlinked_access_approved boolean NOT NULL DEFAULT false;
