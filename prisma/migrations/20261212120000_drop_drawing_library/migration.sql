-- Drawings moved off Excalidraw onto the PDF markup engine (drawings-on-markup plan, 2026-12-12),
-- and the Excalidraw libraries went with it. This column held each user's saved Excalidraw
-- library; nothing reads or writes it any more.
--
-- One-way: an image older than this migration expects the column, so rolling back past it needs
-- the column added back (20260719000000_drawing_library's ALTER, run by hand).

ALTER TABLE "user_preference"
DROP COLUMN IF EXISTS "drawing_library";
