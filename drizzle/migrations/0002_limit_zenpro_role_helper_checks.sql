CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN _user_id = (SELECT auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.user_roles caller_role
        WHERE caller_role.user_id = (SELECT auth.uid())
          AND caller_role.role = 'admin'::public.app_role
      )
    THEN EXISTS (
      SELECT 1 FROM public.user_roles target_role
      WHERE target_role.user_id = _user_id AND target_role.role = _role
    )
    ELSE false
  END;
$$;

CREATE OR REPLACE FUNCTION public.is_approved(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN _user_id = (SELECT auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.user_roles caller_role
        WHERE caller_role.user_id = (SELECT auth.uid())
          AND caller_role.role = 'admin'::public.app_role
      )
    THEN EXISTS (
      SELECT 1 FROM public.profiles target_profile
      WHERE target_profile.id = _user_id
        AND target_profile.approval_status = 'approved'
    )
    ELSE false
  END;
$$;