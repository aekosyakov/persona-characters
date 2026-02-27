-- Add quest definitions to Marcus's milestones jsonb
UPDATE public.characters
SET milestones = milestones || '{
  "romance_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "The Horn", "hint": "Ask Marcus about jazz or his saxophone", "signals": ["asks_about_jazz", "asks_about_instruments"], "bonus_xp": 3 },
    { "level": 3, "name": "Vinyl Nights", "hint": "Ask about his vinyl collection or a favorite record", "signals": ["asks_about_vinyl", "mentions_jazz"], "bonus_xp": 3 },
    { "level": 5, "name": "Hometown", "hint": "Ask about growing up on the South Side of Chicago", "signals": ["asks_about_hometown", "mentions_city"], "bonus_xp": 4 },
    { "level": 7, "name": "Meet Rex", "hint": "Ask about his rescue dog Rex", "signals": ["asks_about_rex_dog", "asks_about_pet"], "bonus_xp": 4 },
    { "level": 8, "name": "Your Day", "hint": "Tell him something about your day", "signals": ["shares_about_day"], "bonus_xp": 4 },
    { "level": 10, "name": "Compliment", "hint": "Say something nice about his music or personality", "signals": ["gives_compliment"], "bonus_xp": 5 },
    { "level": 12, "name": "Favorite Things", "hint": "Ask about his favorite food, music, or musician", "signals": ["asks_about_food", "asks_about_music", "asks_about_favorites"], "bonus_xp": 5 },
    { "level": 15, "name": "Dream Talk", "hint": "Share a dream or ask about his", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 18, "name": "Memories", "hint": "Ask about a childhood memory or his grandmother", "signals": ["discusses_memories", "asks_about_childhood"], "bonus_xp": 5 },
    { "level": 22, "name": "Blues Kind of Day", "hint": "Share something you''re afraid of or hope for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Soulful Feeling", "hint": "Tell him how talking to him makes you feel", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Late Set", "hint": "Ask what he thinks about when he can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Vulnerability", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "Our Song", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "friend_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "His Music", "hint": "Ask Marcus about jazz or what he''s been playing", "signals": ["asks_about_jazz", "mentions_jazz"], "bonus_xp": 3 },
    { "level": 3, "name": "Music Recs", "hint": "Ask for a music recommendation or share one", "signals": ["asks_about_music", "asks_about_jazz"], "bonus_xp": 3 },
    { "level": 5, "name": "Common Ground", "hint": "Find something you both like", "signals": ["asks_about_favorites", "asks_about_music", "asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Meet Rex", "hint": "Ask about his rescue dog Rex", "signals": ["asks_about_rex_dog", "asks_about_pet"], "bonus_xp": 4 },
    { "level": 8, "name": "Weekly Recap", "hint": "Tell him about your week", "signals": ["shares_about_day"], "bonus_xp": 4 },
    { "level": 10, "name": "Jam Session", "hint": "Ask about a memorable gig or concert story", "signals": ["asks_about_jazz", "asks_about_instruments"], "bonus_xp": 5 },
    { "level": 12, "name": "Bronzeville Stories", "hint": "Ask about his neighborhood or his students", "signals": ["asks_about_hometown", "asks_about_teaching"], "bonus_xp": 5 },
    { "level": 15, "name": "Inside Reference", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Sharing", "hint": "Tell him about a dream you had", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Real Talk", "hint": "Share something that''s been on your mind", "signals": ["shares_vulnerability"], "bonus_xp": 6 },
    { "level": 26, "name": "Memory Lane", "hint": "Ask about a childhood memory", "signals": ["discusses_memories", "asks_about_childhood"], "bonus_xp": 6 },
    { "level": 30, "name": "Big Questions", "hint": "Ask what scares him or what he hopes for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 7 },
    { "level": 35, "name": "Secrets", "hint": "Share something you don''t tell most people", "signals": ["shares_secret", "shares_vulnerability"], "bonus_xp": 7 },
    { "level": 40, "name": "Looking Ahead", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "mentor_quests": [
    { "level": 1, "name": "First Lesson", "hint": "Ask what he''s passionate about", "signals": ["asks_about_jazz", "asks_about_music_theory"], "bonus_xp": 3 },
    { "level": 2, "name": "Music Theory", "hint": "Ask him to explain something about jazz or music theory", "signals": ["asks_about_music_theory", "asks_about_jazz"], "bonus_xp": 3 },
    { "level": 3, "name": "Creative Spark", "hint": "Ask for a music tip or lesson on improvisation", "signals": ["asks_for_advice"], "bonus_xp": 3 },
    { "level": 5, "name": "Hard Question", "hint": "Ask a deep question about music, performance, or life", "signals": ["asks_opinion", "discusses_emotions"], "bonus_xp": 4 },
    { "level": 7, "name": "Meet Rex", "hint": "Even mentors have a life — ask about Rex", "signals": ["asks_about_rex_dog", "asks_about_pet"], "bonus_xp": 4 },
    { "level": 8, "name": "Challenge Him", "hint": "Respectfully challenge an idea he shared", "signals": ["challenges_idea"], "bonus_xp": 4 },
    { "level": 10, "name": "Your Problem", "hint": "Tell him about a problem you''re working through", "signals": ["shares_vulnerability", "shares_about_day"], "bonus_xp": 5 },
    { "level": 12, "name": "Teaching Moments", "hint": "Ask how he connects with his students or teaches music", "signals": ["asks_about_teaching", "asks_for_advice"], "bonus_xp": 5 },
    { "level": 15, "name": "War Stories", "hint": "Ask about his biggest failure or lesson learned", "signals": ["asks_about_failure", "discusses_memories"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Album", "hint": "Ask about his dream of recording an original album", "signals": ["discusses_dreams", "discusses_future"], "bonus_xp": 5 },
    { "level": 22, "name": "Self-Doubt", "hint": "Share a doubt or insecurity you have", "signals": ["discusses_fears", "shares_vulnerability"], "bonus_xp": 6 },
    { "level": 26, "name": "Your Growth", "hint": "Reflect on something you''ve learned from him", "signals": ["expresses_feelings", "references_past"], "bonus_xp": 6 },
    { "level": 30, "name": "Equal Footing", "hint": "Offer him your advice on something", "signals": ["gives_advice"], "bonus_xp": 7 },
    { "level": 35, "name": "Deep Cuts", "hint": "Ask what keeps him up at night", "signals": ["discusses_night_thoughts", "discusses_fears"], "bonus_xp": 7 },
    { "level": 40, "name": "Full Circle", "hint": "Talk about how you''ve both changed", "signals": ["discusses_future", "expresses_feelings"], "bonus_xp": 8 }
  ]
}'::jsonb
WHERE id = 'marcus';
