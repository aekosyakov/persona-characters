-- ============================================================================
-- Migration: Interest Taxonomy System
-- Three tables: interest_categories, interest_subcategories, character_interests
-- Plus denormalized cache column on characters
-- ============================================================================

-- Categories (16 rows)
CREATE TABLE IF NOT EXISTS interest_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL,
  color TEXT NOT NULL,
  display_order INT NOT NULL,
  translations JSONB DEFAULT '{}'
);

-- Subcategories (~200 rows)
CREATE TABLE IF NOT EXISTS interest_subcategories (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES interest_categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  display_order INT NOT NULL,
  is_primary BOOLEAN DEFAULT false,
  translations JSONB DEFAULT '{}'
);

-- Junction table (M:M characters <-> subcategories)
CREATE TABLE IF NOT EXISTS character_interests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  subcategory_id TEXT NOT NULL REFERENCES interest_subcategories(id) ON DELETE CASCADE,
  specific_items JSONB DEFAULT '[]',
  UNIQUE(character_id, subcategory_id)
);

-- Denormalized cache on characters for fast reads
ALTER TABLE characters ADD COLUMN IF NOT EXISTS structured_interests JSONB DEFAULT NULL;

-- Indexes
CREATE INDEX IF NOT EXISTS idx_char_interests_sub ON character_interests(subcategory_id);
CREATE INDEX IF NOT EXISTS idx_char_interests_char ON character_interests(character_id);
CREATE INDEX IF NOT EXISTS idx_characters_structured_gin ON characters USING GIN (structured_interests);
CREATE INDEX IF NOT EXISTS idx_interest_sub_category ON interest_subcategories(category_id);

-- RLS: categories and subcategories are public read
ALTER TABLE interest_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE interest_subcategories ENABLE ROW LEVEL SECURITY;
ALTER TABLE character_interests ENABLE ROW LEVEL SECURITY;

CREATE POLICY "interest_categories_read" ON interest_categories
  FOR SELECT USING (true);

CREATE POLICY "interest_categories_write" ON interest_categories
  FOR ALL USING (auth.role() = 'service_role');

CREATE POLICY "interest_subcategories_read" ON interest_subcategories
  FOR SELECT USING (true);

CREATE POLICY "interest_subcategories_write" ON interest_subcategories
  FOR ALL USING (auth.role() = 'service_role');

CREATE POLICY "character_interests_read" ON character_interests
  FOR SELECT USING (true);

CREATE POLICY "character_interests_write" ON character_interests
  FOR ALL USING (auth.role() = 'service_role');

-- RPC for searching characters by interest
CREATE OR REPLACE FUNCTION search_by_interest(
  p_category TEXT DEFAULT NULL,
  p_subcategory TEXT DEFAULT NULL
)
RETURNS SETOF characters AS $$
  SELECT DISTINCT c.* FROM characters c
  JOIN character_interests ci ON c.id = ci.character_id
  WHERE (p_category IS NULL OR ci.subcategory_id LIKE p_category || '__%')
    AND (p_subcategory IS NULL OR ci.subcategory_id = p_subcategory)
  ORDER BY c.popularity_score DESC;
$$ LANGUAGE sql STABLE;
