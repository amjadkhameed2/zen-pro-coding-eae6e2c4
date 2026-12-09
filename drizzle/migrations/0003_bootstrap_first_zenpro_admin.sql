CREATE OR REPLACE FUNCTION public.bootstrap_first_admin()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_email text;
  v_email_confirmed_at timestamptz;
  v_profile_id uuid;
BEGIN
  IF v_user_id IS NULL OR v_user_id <> '8bef7a83-9dca-4c1f-b7d1-233adab5e35c'::uuid THEN
    RAISE EXCEPTION 'This first-admin setup is not available for this account';
  END IF;

  SELECT lower(u.email), u.email_confirmed_at
    INTO v_email, v_email_confirmed_at
    FROM auth.users AS u
    WHERE u.id = v_user_id;

  IF NOT FOUND OR v_email <> 'amjadkhameed@carecloud.com' OR v_email_confirmed_at IS NULL THEN
    RAISE EXCEPTION 'The target account must have a confirmed email';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('zenpro:first-admin-bootstrap'));

  IF EXISTS (
    SELECT 1 FROM public.system_config
    WHERE key = 'zenpro_first_admin_bootstrap_used'
  ) THEN
    RAISE EXCEPTION 'The first-admin setup has already been used';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE role = 'admin'::public.app_role
  ) THEN
    RAISE EXCEPTION 'An administrator already exists';
  END IF;

  SELECT p.id INTO v_profile_id
    FROM public.profiles AS p
    WHERE p.id = v_user_id
      AND p.approval_status = 'pending'::public.approval_status;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The account is not awaiting approval';
  END IF;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (v_user_id, 'admin'::public.app_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  UPDATE public.profiles
    SET approval_status = 'approved'::public.approval_status
    WHERE id = v_profile_id;

  INSERT INTO public.system_config (key, value, is_secret, updated_by, updated_at)
  VALUES ('zenpro_first_admin_bootstrap_used', 'consumed', true, v_user_id, now());

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.bootstrap_first_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bootstrap_first_admin() TO authenticated;