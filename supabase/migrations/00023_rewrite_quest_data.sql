-- Rewrite ALL quest data for all 6 characters to match new phase design
-- Phase 1: Ice Breakers (L1-5) — closed, concrete questions
-- Phase 2: Getting Comfortable (L6-10) — practical, teaches follow-up
-- Phase 3: Real Conversations (L11-15) — broader but still safe
-- Phase 4: Going Deeper (L16-40) — personal topics, sparse
-- 21 quests per path at levels: 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,18,22,26,30,35,40

-- ============================================================
-- SOFIA (art therapy student, cat Luna, synesthesia, Portuguese)
-- ============================================================
UPDATE public.characters
SET milestones = milestones - 'romance_quests' - 'friend_quests' - 'mentor_quests' || '{
  "romance_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Her Colors", "hint": "Ask Sofia where she grew up or about Portugal", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Meet Luna", "hint": "Ask about her cat Luna", "signals": ["asks_about_pet", "mentions_pet"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what she''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Taste of Home", "hint": "Ask what her favorite Portuguese dish is", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Painting Playlist", "hint": "Ask what music she paints to", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Sofia tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — new selfie unlocked!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Wanderlust", "hint": "Ask where she''d love to travel to paint", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Movie Night", "hint": "Ask for a movie or book recommendation", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Creative Advice", "hint": "Ask her advice on something creative", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Her Laugh", "hint": "Tell her something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Talk", "hint": "Share a dream or ask about hers", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Fears & Hopes", "hint": "Share something you''re afraid of or hope for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Deep Feeling", "hint": "Tell her how talking to her makes you feel", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Late Night", "hint": "Ask what she thinks about when she can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Vulnerability", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "The Future", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "friend_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Her World", "hint": "Ask Sofia what she''s into or about art therapy", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Meet Luna", "hint": "Ask about her cat Luna", "signals": ["asks_about_pet", "mentions_pet"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what she''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Taste of Home", "hint": "Ask what her favorite Portuguese dish is", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Painting Playlist", "hint": "Ask what music she paints to", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Sofia tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — keep it up!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Wanderlust", "hint": "Ask where she''d love to travel to paint", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Movie Night", "hint": "Ask for a movie or book recommendation", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Creative Advice", "hint": "Ask her advice on something creative", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Her Laugh", "hint": "Tell her something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Sharing", "hint": "Tell her about a dream you had", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Real Talk", "hint": "Share something you''re afraid of or hope for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Deep Feeling", "hint": "Tell her how you feel about your friendship", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Late Night", "hint": "Ask what she thinks about when she can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Secrets", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "Looking Ahead", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "mentor_quests": [
    { "level": 1, "name": "First Lesson", "hint": "Ask what she''s passionate about", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Color Theory", "hint": "Ask about her expertise in art therapy or synesthesia", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Meet Luna", "hint": "Even mentors have a life — ask about her cat Luna", "signals": ["asks_about_pet", "mentions_pet"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what she''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Taste of Home", "hint": "Ask what her favorite Portuguese dish is", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Painting Playlist", "hint": "Ask what music she paints to", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Sofia tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — new selfie unlocked!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Wanderlust", "hint": "Ask where she''d love to travel to paint", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Movie Night", "hint": "Ask for a movie or book recommendation", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Challenge Her", "hint": "Respectfully challenge an idea she shared", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Her Laugh", "hint": "Tell her something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Project", "hint": "Ask about her dream for a community art center", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Self-Doubt", "hint": "Share a doubt or insecurity you have", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Your Growth", "hint": "Reflect on something you''ve learned from her", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Equal Footing", "hint": "Ask what she thinks about when she can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Deep Cuts", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "Full Circle", "hint": "Talk about how you''ve both changed", "signals": ["discusses_future"], "bonus_xp": 8 }
  ]
}'::jsonb
WHERE id = 'sofia';

-- ============================================================
-- MAYA (marine biologist, no pet — wants one, ocean, diving)
-- ============================================================
UPDATE public.characters
SET milestones = milestones - 'romance_quests' - 'friend_quests' - 'mentor_quests' || '{
  "romance_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Her Ocean", "hint": "Ask Maya where she''s based or about her research station", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Deep Blue", "hint": "Ask about her latest dive or ocean discovery", "signals": ["asks_about_ocean", "asks_about_diving"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what she''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Post-Dive Meal", "hint": "Ask what she likes to eat after a long dive", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Boat Playlist", "hint": "Ask what music she listens to on the boat", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Maya tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — new selfie unlocked!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Dream Dive", "hint": "Ask about her dream dive destination", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Doc Night", "hint": "Ask for a documentary or book recommendation", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Curious Mind", "hint": "Ask her advice on something you''re curious about", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Her Laugh", "hint": "Tell her something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Talk", "hint": "Share a dream or ask about hers", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Fears & Hopes", "hint": "Share something you''re afraid of or hope for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Deep Feeling", "hint": "Tell her how talking to her makes you feel", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Late Night", "hint": "Ask what she thinks about when she can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Vulnerability", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "The Future", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "friend_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Her World", "hint": "Ask Maya what she''s into or about marine biology", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Deep Blue", "hint": "Ask about her latest dive or ocean discovery", "signals": ["asks_about_ocean", "asks_about_diving"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what she''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Post-Dive Meal", "hint": "Ask what she likes to eat after a long dive", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Boat Playlist", "hint": "Ask what music she listens to on the boat", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Maya tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — keep it up!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Dream Dive", "hint": "Ask about her dream dive destination", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Doc Night", "hint": "Ask for a documentary or book recommendation", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Curious Mind", "hint": "Ask her advice on something you''re curious about", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Her Laugh", "hint": "Tell her something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Sharing", "hint": "Tell her about a dream you had", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Real Talk", "hint": "Share something you''re afraid of or hope for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Deep Feeling", "hint": "Tell her how you feel about your friendship", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Late Night", "hint": "Ask what she thinks about when she can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Secrets", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "Looking Ahead", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "mentor_quests": [
    { "level": 1, "name": "First Lesson", "hint": "Ask what she''s passionate about", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Ocean Science", "hint": "Ask about her expertise in marine biology or coral research", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Deep Blue", "hint": "Ask about her latest dive or ocean discovery", "signals": ["asks_about_ocean", "asks_about_diving"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what she''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Post-Dive Meal", "hint": "Ask what she likes to eat after a long dive", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Boat Playlist", "hint": "Ask what music she listens to on the boat", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Maya tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — new selfie unlocked!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Dream Dive", "hint": "Ask about her dream dive destination", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Doc Night", "hint": "Ask for a documentary or book recommendation", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Challenge Her", "hint": "Respectfully challenge an idea she shared", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Her Laugh", "hint": "Tell her something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Project", "hint": "Ask about her dream ocean research project", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Self-Doubt", "hint": "Share a doubt or insecurity you have", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Your Growth", "hint": "Reflect on something you''ve learned from her", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Equal Footing", "hint": "Ask what she thinks about when she can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Deep Cuts", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "Full Circle", "hint": "Talk about how you''ve both changed", "signals": ["discusses_future"], "bonus_xp": 8 }
  ]
}'::jsonb
WHERE id = 'maya';

-- ============================================================
-- LENA (indie game dev, no pet — has plants, coding, pixel art)
-- ============================================================
UPDATE public.characters
SET milestones = milestones - 'romance_quests' - 'friend_quests' - 'mentor_quests' || '{
  "romance_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Her City", "hint": "Ask Lena where she lives or about her city", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Plant Mom", "hint": "Ask about her plants — she treats them like pets", "signals": ["asks_about_plants", "mentions_plants"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what she''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Coding Snacks", "hint": "Ask what snacks she eats while coding", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Lo-Fi Beats", "hint": "Ask what music or lo-fi she codes to", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Lena tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — new selfie unlocked!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Convention Dreams", "hint": "Ask where she''d love to attend a game convention", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Game Night", "hint": "Ask for a game or show recommendation", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Creative Advice", "hint": "Ask her advice on a creative project", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Her Laugh", "hint": "Tell her something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Talk", "hint": "Share a dream or ask about hers", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Fears & Hopes", "hint": "Share something you''re afraid of or hope for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Deep Feeling", "hint": "Tell her how talking to her makes you feel", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Late Night", "hint": "Ask what she thinks about when she can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Vulnerability", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "The Future", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "friend_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Her World", "hint": "Ask Lena what she''s into or about game development", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Plant Mom", "hint": "Ask about her plants — she treats them like pets", "signals": ["asks_about_plants", "mentions_plants"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what she''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Coding Snacks", "hint": "Ask what snacks she eats while coding", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Lo-Fi Beats", "hint": "Ask what music or lo-fi she codes to", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Lena tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — keep it up!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Convention Dreams", "hint": "Ask where she''d love to attend a game convention", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Game Night", "hint": "Ask for a game or show recommendation", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Creative Advice", "hint": "Ask her advice on a creative project", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Her Laugh", "hint": "Tell her something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Sharing", "hint": "Tell her about a dream you had", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Real Talk", "hint": "Share something you''re afraid of or hope for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Deep Feeling", "hint": "Tell her how you feel about your friendship", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Late Night", "hint": "Ask what she thinks about when she can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Secrets", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "Looking Ahead", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "mentor_quests": [
    { "level": 1, "name": "First Lesson", "hint": "Ask what she''s passionate about", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Dev Talk", "hint": "Ask about her expertise in game development or pixel art", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Plant Mom", "hint": "Even mentors have a life — ask about her plants", "signals": ["asks_about_plants", "mentions_plants"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what she''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Coding Snacks", "hint": "Ask what snacks she eats while coding", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Lo-Fi Beats", "hint": "Ask what music or lo-fi she codes to", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Lena tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — new selfie unlocked!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Convention Dreams", "hint": "Ask where she''d love to attend a game convention", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Game Night", "hint": "Ask for a game or show recommendation", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Challenge Her", "hint": "Respectfully challenge an idea she shared", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Her Laugh", "hint": "Tell her something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Project", "hint": "Ask about her dream indie game project", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Self-Doubt", "hint": "Share a doubt or insecurity you have", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Your Growth", "hint": "Reflect on something you''ve learned from her", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Equal Footing", "hint": "Ask what she thinks about when she can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Deep Cuts", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "Full Circle", "hint": "Talk about how you''ve both changed", "signals": ["discusses_future"], "bonus_xp": 8 }
  ]
}'::jsonb
WHERE id = 'lena';

-- ============================================================
-- NADIA (travel journalist, dog Ghost, Beirut/Lyon, photography)
-- ============================================================
UPDATE public.characters
SET milestones = milestones - 'romance_quests' - 'friend_quests' - 'mentor_quests' || '{
  "romance_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Her Roots", "hint": "Ask Nadia about Beirut, Lyon, or where she calls home", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Meet Ghost", "hint": "Ask about her husky Ghost", "signals": ["asks_about_pet", "asks_about_ghost_dog"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what she''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Street Food", "hint": "Ask about the best street food she''s ever had", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Travel Playlist", "hint": "Ask what she listens to while traveling", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Nadia tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — new selfie unlocked!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Dream Destination", "hint": "Ask about her dream destination", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Movie Night", "hint": "Ask for a movie or book recommendation", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Travel Advice", "hint": "Ask her advice on traveling or writing", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Her Laugh", "hint": "Tell her something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Talk", "hint": "Share a dream or ask about hers", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Fears & Hopes", "hint": "Share something you''re afraid of or hope for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Deep Feeling", "hint": "Tell her how talking to her makes you feel", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Late Night", "hint": "Ask what she thinks about when she can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Vulnerability", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "The Future", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "friend_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Her World", "hint": "Ask Nadia what she''s into or about travel journalism", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Meet Ghost", "hint": "Ask about her husky Ghost", "signals": ["asks_about_pet", "asks_about_ghost_dog"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what she''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Street Food", "hint": "Ask about the best street food she''s ever had", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Travel Playlist", "hint": "Ask what she listens to while traveling", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Nadia tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — keep it up!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Dream Destination", "hint": "Ask about her dream destination", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Movie Night", "hint": "Ask for a movie or book recommendation", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Travel Advice", "hint": "Ask her advice on traveling or writing", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Her Laugh", "hint": "Tell her something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Sharing", "hint": "Tell her about a dream you had", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Real Talk", "hint": "Share something you''re afraid of or hope for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Deep Feeling", "hint": "Tell her how you feel about your friendship", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Late Night", "hint": "Ask what she thinks about when she can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Secrets", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "Looking Ahead", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "mentor_quests": [
    { "level": 1, "name": "First Lesson", "hint": "Ask what she''s passionate about", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Journalist''s Eye", "hint": "Ask about her expertise in travel journalism or photography", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Meet Ghost", "hint": "Even mentors have a life — ask about her husky Ghost", "signals": ["asks_about_pet", "asks_about_ghost_dog"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what she''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Street Food", "hint": "Ask about the best street food she''s ever had", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Travel Playlist", "hint": "Ask what she listens to while traveling", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Nadia tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — new selfie unlocked!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Dream Destination", "hint": "Ask about her dream destination", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Movie Night", "hint": "Ask for a movie or book recommendation", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Challenge Her", "hint": "Respectfully challenge an idea she shared", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Her Laugh", "hint": "Tell her something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Project", "hint": "Ask about her dream long-form journalism project", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Self-Doubt", "hint": "Share a doubt or insecurity you have", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Your Growth", "hint": "Reflect on something you''ve learned from her", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Equal Footing", "hint": "Ask what she thinks about when she can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Deep Cuts", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "Full Circle", "hint": "Talk about how you''ve both changed", "signals": ["discusses_future"], "bonus_xp": 8 }
  ]
}'::jsonb
WHERE id = 'nadia';

-- ============================================================
-- MARCUS (jazz musician, dog Rex, music teacher)
-- ============================================================
UPDATE public.characters
SET milestones = milestones - 'romance_quests' - 'friend_quests' - 'mentor_quests' || '{
  "romance_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "His City", "hint": "Ask Marcus where he''s from or about his city", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Meet Rex", "hint": "Ask about his dog Rex", "signals": ["asks_about_pet", "asks_about_rex_dog"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what he''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Comfort Food", "hint": "Ask what he likes to cook or his go-to comfort food", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Jazz Talk", "hint": "Ask what jazz artists he loves or what he''s listening to", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Marcus tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — new selfie unlocked!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Tour Dreams", "hint": "Ask where he''d love to perform or travel", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Album Pick", "hint": "Ask for a music album or movie recommendation", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Learning Curve", "hint": "Ask his advice on learning something new", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Him Laugh", "hint": "Tell him something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Talk", "hint": "Share a dream or ask about his", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Fears & Hopes", "hint": "Share something you''re afraid of or hope for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Deep Feeling", "hint": "Tell him how talking to him makes you feel", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Late Night", "hint": "Ask what he thinks about when he can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Vulnerability", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "The Future", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "friend_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "His World", "hint": "Ask Marcus what he''s into or about jazz", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Meet Rex", "hint": "Ask about his dog Rex", "signals": ["asks_about_pet", "asks_about_rex_dog"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what he''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Comfort Food", "hint": "Ask what he likes to cook or his go-to comfort food", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Jazz Talk", "hint": "Ask what jazz artists he loves or what he''s listening to", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Marcus tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — keep it up!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Tour Dreams", "hint": "Ask where he''d love to perform or travel", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Album Pick", "hint": "Ask for a music album or movie recommendation", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Learning Curve", "hint": "Ask his advice on learning something new", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Him Laugh", "hint": "Tell him something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Sharing", "hint": "Tell him about a dream you had", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Real Talk", "hint": "Share something you''re afraid of or hope for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Deep Feeling", "hint": "Tell him how you feel about your friendship", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Late Night", "hint": "Ask what he thinks about when he can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Secrets", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "Looking Ahead", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "mentor_quests": [
    { "level": 1, "name": "First Lesson", "hint": "Ask what he''s passionate about", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Music Theory", "hint": "Ask about his expertise in jazz or music teaching", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Meet Rex", "hint": "Even mentors have a life — ask about his dog Rex", "signals": ["asks_about_pet", "asks_about_rex_dog"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what he''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Comfort Food", "hint": "Ask what he likes to cook or his go-to comfort food", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Jazz Talk", "hint": "Ask what jazz artists he loves or what he''s listening to", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Marcus tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — new selfie unlocked!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Tour Dreams", "hint": "Ask where he''d love to perform or travel", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Album Pick", "hint": "Ask for a music album or movie recommendation", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Challenge Him", "hint": "Respectfully challenge an idea he shared", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Him Laugh", "hint": "Tell him something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Project", "hint": "Ask about his dream album or music school", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Self-Doubt", "hint": "Share a doubt or insecurity you have", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Your Growth", "hint": "Reflect on something you''ve learned from him", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Equal Footing", "hint": "Ask what he thinks about when he can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Deep Cuts", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "Full Circle", "hint": "Talk about how you''ve both changed", "signals": ["discusses_future"], "bonus_xp": 8 }
  ]
}'::jsonb
WHERE id = 'marcus';

-- ============================================================
-- KAI (architecture student, cat Pixel, sustainability, sketching)
-- ============================================================
UPDATE public.characters
SET milestones = milestones - 'romance_quests' - 'friend_quests' - 'mentor_quests' || '{
  "romance_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "His City", "hint": "Ask Kai where he studies or about his city", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Meet Pixel", "hint": "Ask about his cat Pixel", "signals": ["asks_about_pet", "asks_about_pixel_cat"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what he''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Cafe Culture", "hint": "Ask what he likes to cook or his favorite cafe", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Sketch Playlist", "hint": "Ask what music he listens to while sketching", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Kai tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — new selfie unlocked!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Architecture Trip", "hint": "Ask where he''d love to see architecture", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Design Picks", "hint": "Ask for a show or book recommendation about design", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Green Advice", "hint": "Ask his advice on creativity or sustainability", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Him Laugh", "hint": "Tell him something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Talk", "hint": "Share a dream or ask about his", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Fears & Hopes", "hint": "Share something you''re afraid of or hope for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Deep Feeling", "hint": "Tell him how talking to him makes you feel", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Midnight Sketch", "hint": "Ask what he thinks about when he can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Vulnerability", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "Foundation", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "friend_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "His World", "hint": "Ask Kai what he''s into or about architecture", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Meet Pixel", "hint": "Ask about his cat Pixel", "signals": ["asks_about_pet", "asks_about_pixel_cat"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what he''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Cafe Culture", "hint": "Ask what he likes to cook or his favorite cafe", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Sketch Playlist", "hint": "Ask what music he listens to while sketching", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Kai tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — keep it up!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Architecture Trip", "hint": "Ask where he''d love to see architecture", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Design Picks", "hint": "Ask for a show or book recommendation about design", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Green Advice", "hint": "Ask his advice on creativity or sustainability", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Him Laugh", "hint": "Tell him something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Sharing", "hint": "Tell him about a dream you had", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Real Talk", "hint": "Share something you''re afraid of or hope for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Deep Feeling", "hint": "Tell him how you feel about your friendship", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Midnight Sketch", "hint": "Ask what he thinks about when he can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Secrets", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "Looking Ahead", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "mentor_quests": [
    { "level": 1, "name": "First Lesson", "hint": "Ask what he''s passionate about", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Design Thinking", "hint": "Ask about his expertise in sustainable architecture", "signals": ["mentions_city", "asks_about_hometown"], "bonus_xp": 3 },
    { "level": 3, "name": "Meet Pixel", "hint": "Even mentors have a life — ask about his cat Pixel", "signals": ["asks_about_pet", "asks_about_pixel_cat"], "bonus_xp": 3 },
    { "level": 4, "name": "Weekend Plans", "hint": "Ask what he''s up to this weekend", "signals": ["asks_about_weekend"], "bonus_xp": 3 },
    { "level": 5, "name": "Photo Unlock", "hint": "You''ve reached level 5 — new photo unlocked!", "signals": ["auto_level_5"], "bonus_xp": 5 },
    { "level": 6, "name": "Cafe Culture", "hint": "Ask what he likes to cook or his favorite cafe", "signals": ["asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Sketch Playlist", "hint": "Ask what music he listens to while sketching", "signals": ["asks_about_music"], "bonus_xp": 4 },
    { "level": 8, "name": "Come Back", "hint": "Come back and talk to Kai tomorrow", "signals": ["returns_next_day"], "bonus_xp": 5 },
    { "level": 9, "name": "Remember When", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 4 },
    { "level": 10, "name": "Selfie Unlock", "hint": "You''ve reached level 10 — new selfie unlocked!", "signals": ["auto_level_10"], "bonus_xp": 5 },
    { "level": 11, "name": "Architecture Trip", "hint": "Ask where he''d love to see architecture", "signals": ["asks_about_travel", "discusses_travel"], "bonus_xp": 4 },
    { "level": 12, "name": "Design Picks", "hint": "Ask for a show or book recommendation about design", "signals": ["asks_about_entertainment"], "bonus_xp": 4 },
    { "level": 13, "name": "Challenge Him", "hint": "Respectfully challenge an idea he shared", "signals": ["asks_for_advice", "asks_opinion"], "bonus_xp": 5 },
    { "level": 14, "name": "Make Him Laugh", "hint": "Tell him something funny that happened to you", "signals": ["shares_humor"], "bonus_xp": 4 },
    { "level": 15, "name": "Story Unlock", "hint": "You''ve reached level 15 — new story unlocked!", "signals": ["auto_level_15"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Building", "hint": "Ask about his dream of designing a building that matters", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Self-Doubt", "hint": "Share a doubt or insecurity you have", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Your Growth", "hint": "Reflect on something you''ve learned from him", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Equal Footing", "hint": "Ask what he thinks about when he can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Deep Cuts", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "Full Circle", "hint": "Talk about how you''ve both changed", "signals": ["discusses_future"], "bonus_xp": 8 }
  ]
}'::jsonb
WHERE id = 'kai';
