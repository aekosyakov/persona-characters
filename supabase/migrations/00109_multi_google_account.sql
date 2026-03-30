-- 00109_multi_google_account.sql
-- Support multiple Google accounts per user.
-- Calendar and YouTube can be from different Google accounts.
-- UNIQUE changes from (user_id) to (user_id, google_email).

-- 1. Drop the old unique constraint on user_id only
ALTER TABLE google_tokens
  DROP CONSTRAINT IF EXISTS google_tokens_user_id_key;

-- Also drop the old index if it exists
DROP INDEX IF EXISTS idx_google_tokens_user;

-- 2. Add new unique constraint on (user_id, google_email)
-- google_email must NOT be null for this to work
UPDATE google_tokens SET google_email = 'unknown' WHERE google_email IS NULL;
ALTER TABLE google_tokens ALTER COLUMN google_email SET NOT NULL;
ALTER TABLE google_tokens ADD CONSTRAINT google_tokens_user_email_key UNIQUE (user_id, google_email);

-- 3. New index for token lookups by user + active
CREATE INDEX idx_google_tokens_user_active
  ON google_tokens(user_id, is_active) WHERE is_active = true;

-- 4. Add google_email to user_integrations so we know which account each service uses
ALTER TABLE user_integrations
  ADD COLUMN IF NOT EXISTS google_email TEXT;
