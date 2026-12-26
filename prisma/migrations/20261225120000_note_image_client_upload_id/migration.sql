-- Each photo upload carries an id made on the device when the photo was queued. Sending the same
-- photo twice (a double tap, two copies of the app open, or the server's answer lost on a weak
-- signal so the app tries again) now finds the first one instead of making a second.
--
-- One per uploader per note. Older photos and URL imports have none, and PostgreSQL never treats
-- two nulls as the same, so they're unaffected.

ALTER TABLE "note_image" ADD COLUMN "client_upload_id" TEXT;

CREATE UNIQUE INDEX "note_image_doc_id_uploaded_by_user_id_client_upload_id_key" ON "note_image"("doc_id", "uploaded_by_user_id", "client_upload_id");
