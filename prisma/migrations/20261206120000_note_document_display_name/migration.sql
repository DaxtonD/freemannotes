-- A document's own name, so it can be renamed.
--
-- A document's file name lives on each of its versions, which is right for history: every
-- version keeps the name it was really uploaded with. But it meant there was nothing to rename.
-- Renaming the latest version would be undone by the next upload; renaming them all would throw
-- away the real names. So the document gets a name of its own, without the extension (that keeps
-- coming from the latest version, so a rename can never turn a PDF into something that won't
-- open), and NULL keeps the old behaviour of using the latest version's file name.

ALTER TABLE "note_document"
ADD COLUMN "display_name" TEXT;
