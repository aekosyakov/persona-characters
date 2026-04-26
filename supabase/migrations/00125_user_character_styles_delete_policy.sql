-- Allow users to delete their own style selection (revert to Natural).
-- Missing from 00117: only SELECT, INSERT, UPDATE were granted.
CREATE POLICY "Users delete own styles"
  ON user_character_styles FOR DELETE USING (auth.uid() = user_id);
