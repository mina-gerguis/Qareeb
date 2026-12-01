-- ========================================================
-- Cairo Map - Famous Cities & Tourist Landmarks Database Schema
-- قم بنسخ هذا الكود بالكامل وتشغيله في لوحة تحكم Supabase
-- (Supabase Dashboard -> SQL Editor -> New Query -> Run)
-- ========================================================

-- 1. Create famous_cities table
CREATE TABLE IF NOT EXISTS public.famous_cities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    cover_image TEXT NOT NULL,
    population TEXT DEFAULT '',
    area TEXT DEFAULT '',
    density TEXT DEFAULT '',
    temperature TEXT DEFAULT '',
    overview TEXT DEFAULT '',
    order_index INT DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 2. Create city_landmarks table
CREATE TABLE IF NOT EXISTS public.city_landmarks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    city_id UUID NOT NULL REFERENCES public.famous_cities(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    cover_image TEXT NOT NULL,
    description TEXT DEFAULT '',
    type TEXT DEFAULT 'معلم سياحي',
    is_popular BOOLEAN DEFAULT false,
    nearby_stations JSONB DEFAULT '[]'::jsonb,
    images JSONB DEFAULT '[]'::jsonb,
    activities JSONB DEFAULT '[]'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- Enable RLS
ALTER TABLE public.famous_cities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.city_landmarks ENABLE ROW LEVEL SECURITY;

-- Admin check (same recursion-safe helper as security_hardening_patch.sql).
-- Defined here so this file is self-contained when run on its own; it is
-- idempotent and safe to run after that patch as well.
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

-- Security Policies for famous_cities.
-- Reads stay public; writes are admin-only. The previous
-- WITH CHECK (true) / USING (true) write policies let anyone holding the
-- public anon key insert, overwrite, or delete every city.
-- The "Allow write access ..." / "Allow public read access ..." names are
-- the policy names found live in the dashboard; drop them too, or the old
-- permissive ALL policy would survive alongside the admin-only ones.
DROP POLICY IF EXISTS "Allow write access for famous_cities" ON public.famous_cities;
DROP POLICY IF EXISTS "Allow public read access for famous_cities" ON public.famous_cities;
DROP POLICY IF EXISTS "Anyone can view famous_cities" ON public.famous_cities;
CREATE POLICY "Anyone can view famous_cities" ON public.famous_cities FOR SELECT USING (true);

DROP POLICY IF EXISTS "Anyone can insert famous_cities" ON public.famous_cities;
DROP POLICY IF EXISTS "Only admins can insert famous_cities" ON public.famous_cities;
CREATE POLICY "Only admins can insert famous_cities" ON public.famous_cities FOR INSERT WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Anyone can update famous_cities" ON public.famous_cities;
DROP POLICY IF EXISTS "Only admins can update famous_cities" ON public.famous_cities;
CREATE POLICY "Only admins can update famous_cities" ON public.famous_cities FOR UPDATE USING (public.is_admin());

DROP POLICY IF EXISTS "Anyone can delete famous_cities" ON public.famous_cities;
DROP POLICY IF EXISTS "Only admins can delete famous_cities" ON public.famous_cities;
CREATE POLICY "Only admins can delete famous_cities" ON public.famous_cities FOR DELETE USING (public.is_admin());

-- Security Policies for city_landmarks (same rule as famous_cities).
DROP POLICY IF EXISTS "Allow write access for city_landmarks" ON public.city_landmarks;
DROP POLICY IF EXISTS "Allow public read access for city_landmarks" ON public.city_landmarks;
DROP POLICY IF EXISTS "Anyone can view city_landmarks" ON public.city_landmarks;
CREATE POLICY "Anyone can view city_landmarks" ON public.city_landmarks FOR SELECT USING (true);

DROP POLICY IF EXISTS "Anyone can insert city_landmarks" ON public.city_landmarks;
DROP POLICY IF EXISTS "Only admins can insert city_landmarks" ON public.city_landmarks;
CREATE POLICY "Only admins can insert city_landmarks" ON public.city_landmarks FOR INSERT WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Anyone can update city_landmarks" ON public.city_landmarks;
DROP POLICY IF EXISTS "Only admins can update city_landmarks" ON public.city_landmarks;
CREATE POLICY "Only admins can update city_landmarks" ON public.city_landmarks FOR UPDATE USING (public.is_admin());

DROP POLICY IF EXISTS "Anyone can delete city_landmarks" ON public.city_landmarks;
DROP POLICY IF EXISTS "Only admins can delete city_landmarks" ON public.city_landmarks;
CREATE POLICY "Only admins can delete city_landmarks" ON public.city_landmarks FOR DELETE USING (public.is_admin());
