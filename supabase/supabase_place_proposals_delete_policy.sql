-- سياسة حذف جدول اقتراحات الأماكن place_proposals في Supabase
-- قم بنسخ هذا الكود وتشغيله في Supabase SQL Editor لتمكين الحذف للأدمن فقط.
--
-- SECURITY FIX: the previous policy allowed ANYONE holding the public anon
-- key to delete every place proposal (USING (true)), and this file also
-- deleted all 'deleted'/'rejected' rows on every run. Deletion is now
-- admin-only, and the one-off cleanup below is removed: run it manually
-- once, from the dashboard, if it is still needed.

-- Admin check (same recursion-safe helper as security_hardening_patch.sql).
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT COALESCE(
    (SELECT is_admin FROM public.profiles WHERE id = auth.uid()),
    FALSE
  );
$$;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, anon;

-- Replace the open delete policy with an admin-only one.
DROP POLICY IF EXISTS "Allow delete on place_proposals" ON public.place_proposals;
DROP POLICY IF EXISTS "Only admins can delete place proposals" ON public.place_proposals;
CREATE POLICY "Only admins can delete place proposals"
ON public.place_proposals
FOR DELETE
USING (public.is_admin());
