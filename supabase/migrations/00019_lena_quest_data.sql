-- Add quest definitions to Lena's milestones jsonb
UPDATE public.characters
SET milestones = milestones || '{
  "romance_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Player Two", "hint": "Ask Lena about her games or what she''s working on", "signals": ["asks_about_games", "mentions_gaming"], "bonus_xp": 3 },
    { "level": 3, "name": "Pixel Art", "hint": "Ask about her art style or pixel art", "signals": ["asks_about_pixel_art", "asks_about_game_design"], "bonus_xp": 3 },
    { "level": 5, "name": "Hometown", "hint": "Ask where she grew up or about Finland", "signals": ["asks_about_hometown", "mentions_city"], "bonus_xp": 4 },
    { "level": 7, "name": "Meet Monty", "hint": "Ask about her monstera plant Monty", "signals": ["asks_about_plants", "mentions_pet"], "bonus_xp": 4 },
    { "level": 8, "name": "Your Day", "hint": "Tell her something about your day", "signals": ["shares_about_day"], "bonus_xp": 4 },
    { "level": 10, "name": "Compliment", "hint": "Say something nice about her games or personality", "signals": ["gives_compliment"], "bonus_xp": 5 },
    { "level": 12, "name": "Favorite Things", "hint": "Ask about her favorite food, music, or game", "signals": ["asks_about_food", "asks_about_music", "asks_about_favorites"], "bonus_xp": 5 },
    { "level": 15, "name": "Dream Talk", "hint": "Share a dream or ask about hers", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 18, "name": "Memories", "hint": "Ask about a childhood memory", "signals": ["discusses_memories", "asks_about_childhood"], "bonus_xp": 5 },
    { "level": 22, "name": "Boss Fight Feelings", "hint": "Share something you''re afraid of or hope for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Critical Hit", "hint": "Tell her how talking to her makes you feel", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Late Night Code", "hint": "Ask what she thinks about when she can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Vulnerability", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "New Game Plus", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "friend_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Her Games", "hint": "Ask Lena about indie games or what she''s developing", "signals": ["asks_about_games", "asks_about_indie"], "bonus_xp": 3 },
    { "level": 3, "name": "Co-Op Mode", "hint": "Talk about games you both enjoy or co-op experiences", "signals": ["mentions_gaming", "asks_about_games"], "bonus_xp": 3 },
    { "level": 5, "name": "Common Ground", "hint": "Find something you both like", "signals": ["asks_about_favorites", "asks_about_music", "asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Meet Monty", "hint": "Ask about her monstera plant Monty", "signals": ["asks_about_plants", "mentions_pet"], "bonus_xp": 4 },
    { "level": 8, "name": "Weekly Recap", "hint": "Tell her about your week", "signals": ["shares_about_day"], "bonus_xp": 4 },
    { "level": 10, "name": "Game Jam Vibes", "hint": "Ask her opinion on game jams or a coding project", "signals": ["asks_opinion", "asks_about_coding"], "bonus_xp": 5 },
    { "level": 12, "name": "Berlin Stories", "hint": "Ask about life in Berlin or her streaming community", "signals": ["asks_about_hometown", "mentions_city"], "bonus_xp": 5 },
    { "level": 15, "name": "Inside Reference", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Sharing", "hint": "Tell her about a dream you had", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Real Talk", "hint": "Share something that''s been on your mind", "signals": ["shares_vulnerability"], "bonus_xp": 6 },
    { "level": 26, "name": "Memory Lane", "hint": "Ask about a childhood memory", "signals": ["discusses_memories", "asks_about_childhood"], "bonus_xp": 6 },
    { "level": 30, "name": "Big Questions", "hint": "Ask what scares her or what she hopes for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 7 },
    { "level": 35, "name": "Secrets", "hint": "Share something you don''t tell most people", "signals": ["shares_secret", "shares_vulnerability"], "bonus_xp": 7 },
    { "level": 40, "name": "Looking Ahead", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "mentor_quests": [
    { "level": 1, "name": "First Lesson", "hint": "Ask what she''s passionate about", "signals": ["asks_about_games", "asks_about_game_design"], "bonus_xp": 3 },
    { "level": 2, "name": "Code 101", "hint": "Ask her to explain something about game development or coding", "signals": ["asks_about_coding", "asks_about_game_design"], "bonus_xp": 3 },
    { "level": 3, "name": "Creative Spark", "hint": "Ask for a game design tip or creative exercise", "signals": ["asks_for_advice"], "bonus_xp": 3 },
    { "level": 5, "name": "Hard Question", "hint": "Ask a deep question about indie games or the creative process", "signals": ["asks_opinion", "asks_about_indie"], "bonus_xp": 4 },
    { "level": 7, "name": "Meet Monty", "hint": "Even mentors have a life — ask about Monty the monstera", "signals": ["asks_about_plants", "mentions_pet"], "bonus_xp": 4 },
    { "level": 8, "name": "Challenge Her", "hint": "Respectfully challenge an idea she shared", "signals": ["challenges_idea"], "bonus_xp": 4 },
    { "level": 10, "name": "Your Problem", "hint": "Tell her about a problem you''re working through", "signals": ["shares_vulnerability", "shares_about_day"], "bonus_xp": 5 },
    { "level": 12, "name": "Honest Feedback", "hint": "Ask for honest feedback on something you did", "signals": ["asks_for_advice"], "bonus_xp": 5 },
    { "level": 15, "name": "War Stories", "hint": "Ask about her biggest failure or lesson learned", "signals": ["asks_about_failure", "discusses_memories"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Game", "hint": "Ask about her vision for Lucid and what drives it", "signals": ["discusses_dreams", "discusses_future"], "bonus_xp": 5 },
    { "level": 22, "name": "Self-Doubt", "hint": "Share a doubt or insecurity you have", "signals": ["discusses_fears", "shares_vulnerability"], "bonus_xp": 6 },
    { "level": 26, "name": "Your Growth", "hint": "Reflect on something you''ve learned from her", "signals": ["expresses_feelings", "references_past"], "bonus_xp": 6 },
    { "level": 30, "name": "Equal Footing", "hint": "Offer her your advice on something", "signals": ["gives_advice"], "bonus_xp": 7 },
    { "level": 35, "name": "Deep Cuts", "hint": "Ask what keeps her up at night about her career", "signals": ["discusses_night_thoughts", "discusses_fears"], "bonus_xp": 7 },
    { "level": 40, "name": "Full Circle", "hint": "Talk about how you''ve both changed", "signals": ["discusses_future", "expresses_feelings"], "bonus_xp": 8 }
  ]
}'::jsonb
WHERE id = 'lena';
