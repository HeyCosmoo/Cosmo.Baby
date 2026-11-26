-- =====================================================================
-- COSMO PRIVATE — SUPABASE POSTGRESQL + STORAGE + RLS SETUP
-- Paste and run this entire script in the Supabase SQL Editor.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Tables
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  is_banned BOOLEAN NOT NULL DEFAULT FALSE,
  is_protected BOOLEAN NOT NULL DEFAULT FALSE,
  invite_key_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- If upgrading an existing table, ensure is_protected exists
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_protected BOOLEAN NOT NULL DEFAULT FALSE;

-- Database-level guard: protected root admin cannot be banned, demoted, or deleted
CREATE OR REPLACE FUNCTION public.guard_protected_admin()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.is_protected THEN
      RAISE EXCEPTION 'Protected root admin account cannot be deleted.';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.is_protected THEN
    IF NEW.is_banned = TRUE OR NEW.role <> 'admin' THEN
      RAISE EXCEPTION 'Protected root admin account cannot be banned or demoted.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_protected_admin ON public.profiles;
CREATE TRIGGER trg_guard_protected_admin
  BEFORE UPDATE OR DELETE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_protected_admin();

CREATE TABLE IF NOT EXISTS public.invite_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  max_uses INTEGER NOT NULL DEFAULT 1 CHECK (max_uses BETWEEN 1 AND 100),
  uses_count INTEGER NOT NULL DEFAULT 0,
  is_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  note TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.invite_key_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invite_key_id UUID NOT NULL REFERENCES public.invite_keys(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.tools (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('Automation', 'Performance', 'Utilities')),
  description TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'cpu',
  file_format TEXT NOT NULL DEFAULT '.exe',
  file_size_label TEXT NOT NULL DEFAULT '1.0 MB',
  storage_type TEXT NOT NULL DEFAULT 'bucket' CHECK (storage_type IN ('bucket', 'external', 'demo')),
  storage_path TEXT NOT NULL DEFAULT '',
  original_filename TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'working' CHECK (status IN ('working', 'maintenance')),
  download_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.download_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tool_id UUID NOT NULL REFERENCES public.tools(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  downloaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Public vouches table stores NO author/admin identity so viewers cannot tell who posted them
CREATE TABLE IF NOT EXISTS public.vouches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  display_username TEXT NOT NULL,
  role_label TEXT NOT NULL DEFAULT 'Member',
  quote TEXT NOT NULL,
  stars INTEGER NOT NULL DEFAULT 5 CHECK (stars BETWEEN 1 AND 5),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Helper Functions (Admin & Active Member Checks)
CREATE OR REPLACE FUNCTION public.is_active_member()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND is_banned = FALSE
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin' AND is_banned = FALSE
  );
$$;

-- 3. Row-Level Security (Strict Private Isolation)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invite_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invite_key_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tools ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.download_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vouches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_read_own" ON public.profiles;
CREATE POLICY "profiles_read_own" ON public.profiles
  FOR SELECT USING (id = auth.uid() OR public.is_active_admin());

DROP POLICY IF EXISTS "tools_read_active_members" ON public.tools;
CREATE POLICY "tools_read_active_members" ON public.tools
  FOR SELECT USING (public.is_active_member());

DROP POLICY IF EXISTS "tools_admin_insert" ON public.tools;
CREATE POLICY "tools_admin_insert" ON public.tools
  FOR INSERT WITH CHECK (public.is_active_admin());

DROP POLICY IF EXISTS "tools_admin_update" ON public.tools;
CREATE POLICY "tools_admin_update" ON public.tools
  FOR UPDATE USING (public.is_active_admin());

DROP POLICY IF EXISTS "tools_admin_delete" ON public.tools;
CREATE POLICY "tools_admin_delete" ON public.tools
  FOR DELETE USING (public.is_active_admin());

DROP POLICY IF EXISTS "vouches_public_read" ON public.vouches;
CREATE POLICY "vouches_public_read" ON public.vouches
  FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "vouches_admin_insert" ON public.vouches;
CREATE POLICY "vouches_admin_insert" ON public.vouches
  FOR INSERT WITH CHECK (public.is_active_admin());

DROP POLICY IF EXISTS "vouches_admin_delete" ON public.vouches;
CREATE POLICY "vouches_admin_delete" ON public.vouches
  FOR DELETE USING (public.is_active_admin());

-- 4. RPCs (Atomic Key Validation, Redemption, Downloads, Admin Controls)
CREATE OR REPLACE FUNCTION public.validate_invite_key(p_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key RECORD;
  v_remaining INTEGER;
BEGIN
  SELECT max_uses, uses_count, is_revoked INTO v_key
  FROM public.invite_keys
  WHERE code = UPPER(TRIM(p_code));

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', FALSE, 'error', 'Invite key not found.');
  END IF;
  IF v_key.is_revoked THEN
    RETURN jsonb_build_object('valid', FALSE, 'error', 'This invite key has been revoked.');
  END IF;
  v_remaining := v_key.max_uses - v_key.uses_count;
  IF v_remaining <= 0 THEN
    RETURN jsonb_build_object('valid', FALSE, 'error', 'This invite key has already been claimed.');
  END IF;

  RETURN jsonb_build_object(
    'valid', TRUE,
    'type', CASE WHEN v_key.max_uses = 1 THEN 'single-use' ELSE 'multi-use' END,
    'remainingUses', v_remaining
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.redeem_invite_and_create_profile(
  p_username TEXT,
  p_invite_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_name TEXT := TRIM(p_username);
  v_code TEXT := UPPER(TRIM(p_invite_code));
  v_key RECORD;
  v_role TEXT := 'member';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication session required.';
  END IF;
  IF v_clean_name !~ '^[a-zA-Z0-9_-]{3,24}$' THEN
    RAISE EXCEPTION 'Invalid username format.';
  END IF;

  SELECT * INTO v_key
  FROM public.invite_keys
  WHERE code = v_code
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid invite key.';
  END IF;
  IF v_key.is_revoked THEN
    RAISE EXCEPTION 'This invite key has been revoked.';
  END IF;
  IF v_key.uses_count >= v_key.max_uses THEN
    RAISE EXCEPTION 'This invite key has already reached its claim limit.';
  END IF;

  INSERT INTO public.profiles (id, username, role, is_banned, invite_key_code)
  VALUES (v_uid, v_clean_name, v_role, FALSE, v_code);

  UPDATE public.invite_keys
  SET uses_count = uses_count + 1
  WHERE id = v_key.id;

  INSERT INTO public.invite_key_claims (invite_key_id, user_id)
  VALUES (v_key.id, v_uid);

  RETURN jsonb_build_object('id', v_uid, 'username', v_clean_name, 'role', v_role);
END;
$$;

CREATE OR REPLACE FUNCTION public.increment_tool_download(p_tool_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status TEXT;
BEGIN
  IF NOT public.is_active_member() THEN
    RAISE EXCEPTION 'Unauthorized or banned account.';
  END IF;

  SELECT status INTO v_status FROM public.tools WHERE id = p_tool_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Utility not found.';
  END IF;
  IF v_status = 'maintenance' THEN
    RAISE EXCEPTION 'Utility is currently under maintenance.';
  END IF;

  UPDATE public.tools SET download_count = download_count + 1 WHERE id = p_tool_id;
  INSERT INTO public.download_logs (tool_id, user_id) VALUES (p_tool_id, auth.uid());
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_keys()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', k.id,
        'code', k.code,
        'max_uses', k.max_uses,
        'uses_count', k.uses_count,
        'is_revoked', k.is_revoked,
        'note', k.note,
        'created_at', k.created_at,
        'claims', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'userId', p.id,
              'username', p.username,
              'isBanned', p.is_banned,
              'claimedAt', c.claimed_at
            ) ORDER BY c.claimed_at DESC
          )
          FROM public.invite_key_claims c
          JOIN public.profiles p ON p.id = c.user_id
          WHERE c.invite_key_id = k.id
        ), '[]'::jsonb)
      ) ORDER BY k.created_at DESC
    )
    FROM public.invite_keys k
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_generate_key(p_code TEXT, p_max_uses INTEGER, p_note TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT := UPPER(TRIM(p_code));
  v_row public.invite_keys%ROWTYPE;
BEGIN
  IF NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  INSERT INTO public.invite_keys (code, max_uses, note, created_by)
  VALUES (v_code, GREATEST(1, LEAST(100, p_max_uses)), COALESCE(p_note, ''), auth.uid())
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_key_revoked(p_key_id UUID, p_revoked BOOLEAN)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_active_admin() THEN RAISE EXCEPTION 'Forbidden'; END IF;
  UPDATE public.invite_keys SET is_revoked = p_revoked WHERE id = p_key_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_key(p_key_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_active_admin() THEN RAISE EXCEPTION 'Forbidden'; END IF;
  DELETE FROM public.invite_keys WHERE id = p_key_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_users()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_active_admin() THEN RAISE EXCEPTION 'Forbidden'; END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'username', p.username,
        'role', p.role,
        'is_banned', p.is_banned,
        'is_protected', p.is_protected,
        'invite_key_code', p.invite_key_code,
        'created_at', p.created_at
      ) ORDER BY p.is_protected DESC, CASE WHEN p.role = 'admin' THEN 0 ELSE 1 END, p.created_at DESC
    )
    FROM public.profiles p
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_user(p_user_id UUID, p_is_banned BOOLEAN, p_role TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_protected BOOLEAN;
BEGIN
  IF NOT public.is_active_admin() THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot ban or demote your own admin account.';
  END IF;

  SELECT is_protected INTO v_protected FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found.';
  END IF;
  IF v_protected THEN
    RAISE EXCEPTION 'This root admin account is protected and cannot be banned or demoted.';
  END IF;

  UPDATE public.profiles
  SET is_banned = p_is_banned,
      role = CASE WHEN p_role IN ('member', 'admin') THEN p_role ELSE role END
  WHERE id = p_user_id;
END;
$$;

-- 5. Private Storage Bucket for .exe Tools
INSERT INTO storage.buckets (id, name, public)
VALUES ('cosmo-tools', 'cosmo-tools', FALSE)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "cosmo_storage_member_read" ON storage.objects;
CREATE POLICY "cosmo_storage_member_read" ON storage.objects
  FOR SELECT USING (bucket_id = 'cosmo-tools' AND public.is_active_member());

DROP POLICY IF EXISTS "cosmo_storage_admin_write" ON storage.objects;
CREATE POLICY "cosmo_storage_admin_write" ON storage.objects
  FOR INSERT WITH CHECK (bucket_id = 'cosmo-tools' AND public.is_active_admin());

DROP POLICY IF EXISTS "cosmo_storage_admin_delete" ON storage.objects;
CREATE POLICY "cosmo_storage_admin_delete" ON storage.objects
  FOR DELETE USING (bucket_id = 'cosmo-tools' AND public.is_active_admin());

-- 6. Seed Starter Invite Keys, Vouches & Tools
INSERT INTO public.invite_keys (code, max_uses, note)
VALUES
  ('COSMO-ALPHA-2026', 1, 'Single-use starter invite'),
  ('COSMO-CIRCLE-05', 5, 'Multi-use circle batch')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.vouches (display_username, role_label, quote, stars)
VALUES
  ('flacis', 'Buyer', 'fast and easy, very good and trusted', 5),
  ('kairo', 'Member', 'super clean launcher and instant updates whenever a build drops', 5),
  ('sora', 'Verified', 'zero bloat, lightweight binaries, and reliable support', 5);

INSERT INTO public.tools (name, version, category, description, icon, file_format, file_size_label, storage_type, original_filename, status, download_count)
VALUES
  ('TG Precision Suite', 'v2.4.1', 'Automation', 'Low-jitter keybind and input timing utility built for consistent frame-accurate desktop workflows.', 'crosshair', '.exe', '4.2 MB', 'demo', 'TG_Precision_v2.4.1.exe', 'working', 34),
  ('FramePace Unlocker', 'v3.1.0', 'Performance', 'Lightweight frame-rate cap remover and D3D11 pacing stabilizer for ultra-responsive desktop rendering.', 'zap', '.exe', '2.8 MB', 'demo', 'FramePace_Unlocker_v3.1.0.exe', 'working', 29),
  ('ClientFlag Studio', 'v1.9.4', 'Utilities', 'Curated configuration preset manager for low-latency profiles, clean visuals, and fast toggles.', 'sliders', '.exe', '1.6 MB', 'demo', 'ClientFlag_Studio_v1.9.4.exe', 'working', 31),
  ('NetBuffer Optimizer', 'v1.2.0', 'Performance', 'Windows socket and QoS packet-pacing helper designed to stabilize latency spikes on congested connections.', 'activity', '.exe', '3.1 MB', 'demo', 'NetBuffer_Optimizer_v1.2.0.exe', 'maintenance', 18);
