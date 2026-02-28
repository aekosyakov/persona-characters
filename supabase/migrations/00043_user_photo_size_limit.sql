-- Limit user photo uploads: 5MB, images only
UPDATE storage.buckets
SET file_size_limit = 5242880,  -- 5MB in bytes
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/gif', 'image/webp']
WHERE id = 'user-photos';
