-- ========================================================
-- Cairo Map - Blog System Database Schema
-- قم بنسخ هذا الكود بالكامل وتشغيله في لوحة تحكم Supabase
-- (Supabase Dashboard -> SQL Editor -> New Query -> Run)
-- ========================================================

-- 1. Create blogs table
CREATE TABLE IF NOT EXISTS public.blogs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    content TEXT NOT NULL,
    excerpt TEXT,
    cover_image TEXT,
    category TEXT DEFAULT 'عام',
    tags TEXT[] DEFAULT '{}',
    author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    author_name TEXT DEFAULT 'فريق خريطة القاهرة',
    author_avatar TEXT,
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published')),
    views_count INT DEFAULT 0,
    likes_count INT DEFAULT 0,
    comments_count INT DEFAULT 0,
    reading_time INT DEFAULT 3,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- Ensure author_avatar column exists if table was created previously
ALTER TABLE public.blogs ADD COLUMN IF NOT EXISTS author_avatar TEXT;
ALTER TABLE public.blogs ADD COLUMN IF NOT EXISTS author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

-- 2. Create blog_comments table
CREATE TABLE IF NOT EXISTS public.blog_comments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    blog_id UUID NOT NULL REFERENCES public.blogs(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    user_name TEXT,
    user_avatar TEXT,
    content TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 3. Create blog_likes table
CREATE TABLE IF NOT EXISTS public.blog_likes (
    blog_id UUID NOT NULL REFERENCES public.blogs(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    PRIMARY KEY (blog_id, user_id)
);

-- 4. Create blog_bookmarks table
CREATE TABLE IF NOT EXISTS public.blog_bookmarks (
    blog_id UUID NOT NULL REFERENCES public.blogs(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    PRIMARY KEY (blog_id, user_id)
);

-- Enable RLS
ALTER TABLE public.blogs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blog_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blog_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blog_bookmarks ENABLE ROW LEVEL SECURITY;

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

-- Security Policies for public.blogs.
-- The previous policies let ANY authenticated user insert, overwrite, or
-- delete ANY blog. Writes are now admin-only. The likes/views/comments
-- counters are maintained by the triggers and RPC below, so the client no
-- longer needs direct UPDATE access to blogs.
DROP POLICY IF EXISTS "Anyone can view blogs" ON public.blogs;
DROP POLICY IF EXISTS "Anyone can view published blogs" ON public.blogs;
CREATE POLICY "Anyone can view published blogs" ON public.blogs
  FOR SELECT USING (status = 'published' OR public.is_admin());

DROP POLICY IF EXISTS "Authenticated users can insert blogs" ON public.blogs;
DROP POLICY IF EXISTS "Only admins can insert blogs" ON public.blogs;
CREATE POLICY "Only admins can insert blogs" ON public.blogs
  FOR INSERT WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Authenticated users can update blogs" ON public.blogs;
DROP POLICY IF EXISTS "Only admins can update blogs" ON public.blogs;
CREATE POLICY "Only admins can update blogs" ON public.blogs
  FOR UPDATE USING (public.is_admin());

DROP POLICY IF EXISTS "Authenticated users can delete blogs" ON public.blogs;
DROP POLICY IF EXISTS "Only admins can delete blogs" ON public.blogs;
CREATE POLICY "Only admins can delete blogs" ON public.blogs
  FOR DELETE USING (public.is_admin());

-- Security Policies for blog_comments.
-- A user may only create a comment as themselves, and may only delete their
-- own comment (admins may delete any comment). There is intentionally no
-- UPDATE policy: comments cannot be edited through the anon/authenticated
-- roles.
DROP POLICY IF EXISTS "Anyone can view comments" ON public.blog_comments;
CREATE POLICY "Anyone can view comments" ON public.blog_comments FOR SELECT USING (true);

DROP POLICY IF EXISTS "Auth users can insert comments" ON public.blog_comments;
DROP POLICY IF EXISTS "Users can insert their own comments" ON public.blog_comments;
CREATE POLICY "Users can insert their own comments" ON public.blog_comments
  FOR INSERT WITH CHECK (auth.role() = 'authenticated' AND auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete comments" ON public.blog_comments;
DROP POLICY IF EXISTS "Users can delete their own comments" ON public.blog_comments;
CREATE POLICY "Users can delete their own comments" ON public.blog_comments
  FOR DELETE USING (auth.uid() = user_id OR public.is_admin());

-- Security Policies for blog_likes.
DROP POLICY IF EXISTS "Anyone can view likes" ON public.blog_likes;
CREATE POLICY "Anyone can view likes" ON public.blog_likes FOR SELECT USING (true);

DROP POLICY IF EXISTS "Auth users can insert likes" ON public.blog_likes;
DROP POLICY IF EXISTS "Users can insert their own likes" ON public.blog_likes;
CREATE POLICY "Users can insert their own likes" ON public.blog_likes
  FOR INSERT WITH CHECK (auth.role() = 'authenticated' AND auth.uid() = user_id);

DROP POLICY IF EXISTS "Auth users can delete likes" ON public.blog_likes;
DROP POLICY IF EXISTS "Users can delete their own likes" ON public.blog_likes;
CREATE POLICY "Users can delete their own likes" ON public.blog_likes
  FOR DELETE USING (auth.uid() = user_id);

-- Security Policies for blog_bookmarks (private to each user).
DROP POLICY IF EXISTS "Users can manage bookmarks" ON public.blog_bookmarks;
DROP POLICY IF EXISTS "Users can view their own bookmarks" ON public.blog_bookmarks;
CREATE POLICY "Users can view their own bookmarks" ON public.blog_bookmarks
  FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can insert their own bookmarks" ON public.blog_bookmarks;
CREATE POLICY "Users can insert their own bookmarks" ON public.blog_bookmarks
  FOR INSERT WITH CHECK (auth.role() = 'authenticated' AND auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can delete their own bookmarks" ON public.blog_bookmarks;
CREATE POLICY "Users can delete their own bookmarks" ON public.blog_bookmarks
  FOR DELETE USING (auth.uid() = user_id);

-- Counters: keep blogs.likes_count / blogs.comments_count in sync from the
-- child tables. These functions run as the table owner (SECURITY DEFINER),
-- so they keep working after direct UPDATE access to blogs is admin-only.
CREATE OR REPLACE FUNCTION public.sync_blog_likes_count()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.blogs
      SET likes_count = COALESCE(likes_count, 0) + 1
      WHERE id = NEW.blog_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.blogs
      SET likes_count = GREATEST(COALESCE(likes_count, 0) - 1, 0)
      WHERE id = OLD.blog_id;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS sync_blog_likes_count ON public.blog_likes;
CREATE TRIGGER sync_blog_likes_count
  AFTER INSERT OR DELETE ON public.blog_likes
  FOR EACH ROW EXECUTE FUNCTION public.sync_blog_likes_count();

CREATE OR REPLACE FUNCTION public.sync_blog_comments_count()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.blogs
      SET comments_count = COALESCE(comments_count, 0) + 1
      WHERE id = NEW.blog_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.blogs
      SET comments_count = GREATEST(COALESCE(comments_count, 0) - 1, 0)
      WHERE id = OLD.blog_id;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS sync_blog_comments_count ON public.blog_comments;
CREATE TRIGGER sync_blog_comments_count
  AFTER INSERT OR DELETE ON public.blog_comments
  FOR EACH ROW EXECUTE FUNCTION public.sync_blog_comments_count();

-- Views: the only counter the client may still bump, via this RPC instead
-- of a direct UPDATE on blogs. Call it with supabase.rpc().
CREATE OR REPLACE FUNCTION public.increment_blog_views(p_blog_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.blogs
    SET views_count = COALESCE(views_count, 0) + 1
    WHERE id = p_blog_id;
END;
$$;
GRANT EXECUTE ON FUNCTION public.increment_blog_views(UUID) TO anon, authenticated;
