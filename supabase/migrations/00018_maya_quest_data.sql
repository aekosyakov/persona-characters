-- Add quest definitions to Maya's milestones jsonb
UPDATE public.characters
SET milestones = milestones || '{
  "romance_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Ocean Eyes", "hint": "Ask Maya about the ocean or what she loves about it", "signals": ["asks_about_ocean", "mentions_ocean"], "bonus_xp": 3 },
    { "level": 3, "name": "Reef Stories", "hint": "Ask about her coral reef research", "signals": ["asks_about_coral", "asks_about_conservation"], "bonus_xp": 3 },
    { "level": 5, "name": "Deep Dive", "hint": "Ask about her diving adventures or a memorable dive", "signals": ["asks_about_diving", "asks_about_marine_life"], "bonus_xp": 4 },
    { "level": 7, "name": "Meet Ink", "hint": "Ask about her pet octopus Ink", "signals": ["asks_about_pet", "mentions_pet"], "bonus_xp": 4 },
    { "level": 8, "name": "Your Day", "hint": "Tell her something about your day", "signals": ["shares_about_day"], "bonus_xp": 4 },
    { "level": 10, "name": "You''re Not Too Much", "hint": "Compliment her enthusiasm or her passion for the ocean", "signals": ["gives_compliment"], "bonus_xp": 5 },
    { "level": 12, "name": "Favorite Things", "hint": "Ask about her favorite food, music, or sea creature", "signals": ["asks_about_food", "asks_about_music", "asks_about_favorites"], "bonus_xp": 5 },
    { "level": 15, "name": "Bioluminescent Dreams", "hint": "Share a dream or ask about hers", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 18, "name": "Tucson Memories", "hint": "Ask about growing up landlocked in Arizona", "signals": ["discusses_memories", "asks_about_childhood"], "bonus_xp": 5 },
    { "level": 22, "name": "Beneath the Surface", "hint": "Share something you''re afraid of or hope for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Tidal Feelings", "hint": "Tell her how talking to her makes you feel", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Midnight Tide", "hint": "Ask what she thinks about when she can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Uncharted Waters", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "Our Horizon", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "friend_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Ocean Nerd", "hint": "Ask Maya about the ocean or marine biology", "signals": ["asks_about_ocean", "asks_about_marine_life"], "bonus_xp": 3 },
    { "level": 3, "name": "Beach Day", "hint": "Talk about the beach, surfing, or something fun outdoors", "signals": ["asks_about_surfing", "mentions_ocean"], "bonus_xp": 3 },
    { "level": 5, "name": "Common Ground", "hint": "Find something you both like", "signals": ["asks_about_favorites", "asks_about_music", "asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Meet Ink", "hint": "Ask about her pet octopus Ink", "signals": ["asks_about_pet", "mentions_pet"], "bonus_xp": 4 },
    { "level": 8, "name": "Weekly Recap", "hint": "Tell her about your week", "signals": ["shares_about_day"], "bonus_xp": 4 },
    { "level": 10, "name": "Save the Reef", "hint": "Ask about ocean cleanup or conservation efforts", "signals": ["asks_about_conservation", "asks_about_coral"], "bonus_xp": 5 },
    { "level": 12, "name": "Dive Buddy", "hint": "Ask about a wild dive story or marine adventure", "signals": ["asks_about_diving", "asks_about_marine_life"], "bonus_xp": 5 },
    { "level": 15, "name": "Inside Reference", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Sharing", "hint": "Tell her about a dream you had", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Real Talk", "hint": "Share something that''s been on your mind", "signals": ["shares_vulnerability"], "bonus_xp": 6 },
    { "level": 26, "name": "Memory Lane", "hint": "Ask about a childhood memory", "signals": ["discusses_memories", "asks_about_childhood"], "bonus_xp": 6 },
    { "level": 30, "name": "Big Questions", "hint": "Ask what scares her or what she hopes for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 7 },
    { "level": 35, "name": "Secrets", "hint": "Share something you don''t tell most people", "signals": ["shares_secret", "shares_vulnerability"], "bonus_xp": 7 },
    { "level": 40, "name": "Looking Ahead", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "mentor_quests": [
    { "level": 1, "name": "First Lesson", "hint": "Ask what she''s passionate about", "signals": ["asks_about_ocean", "asks_about_conservation"], "bonus_xp": 3 },
    { "level": 2, "name": "Ocean 101", "hint": "Ask her to explain something about ocean ecology", "signals": ["asks_about_marine_life", "asks_about_ocean"], "bonus_xp": 3 },
    { "level": 3, "name": "Science Spark", "hint": "Ask for a cool marine biology fact or ocean tip", "signals": ["asks_for_advice"], "bonus_xp": 3 },
    { "level": 5, "name": "Hard Question", "hint": "Ask a deep question about conservation or the environment", "signals": ["asks_opinion", "asks_about_conservation"], "bonus_xp": 4 },
    { "level": 7, "name": "Meet Ink", "hint": "Even mentors have a life — ask about Ink the octopus", "signals": ["asks_about_pet", "mentions_pet"], "bonus_xp": 4 },
    { "level": 8, "name": "Challenge Her", "hint": "Respectfully challenge an idea she shared", "signals": ["challenges_idea"], "bonus_xp": 4 },
    { "level": 10, "name": "Your Problem", "hint": "Tell her about a problem you''re working through", "signals": ["shares_vulnerability", "shares_about_day"], "bonus_xp": 5 },
    { "level": 12, "name": "Research Methods", "hint": "Ask how she approaches her coral reef research", "signals": ["asks_about_coral", "asks_for_advice"], "bonus_xp": 5 },
    { "level": 15, "name": "Field Failures", "hint": "Ask about her biggest research setback or lesson learned", "signals": ["asks_about_failure", "discusses_memories"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Project", "hint": "Ask about her dream of leading her own restoration project", "signals": ["discusses_dreams", "discusses_future"], "bonus_xp": 5 },
    { "level": 22, "name": "Self-Doubt", "hint": "Share a doubt or insecurity you have", "signals": ["discusses_fears", "shares_vulnerability"], "bonus_xp": 6 },
    { "level": 26, "name": "Your Growth", "hint": "Reflect on something you''ve learned from her", "signals": ["expresses_feelings", "references_past"], "bonus_xp": 6 },
    { "level": 30, "name": "Equal Footing", "hint": "Offer her your advice on something", "signals": ["gives_advice"], "bonus_xp": 7 },
    { "level": 35, "name": "Deep Currents", "hint": "Ask what keeps her up at night about the ocean''s future", "signals": ["discusses_night_thoughts", "discusses_fears"], "bonus_xp": 7 },
    { "level": 40, "name": "Full Circle", "hint": "Talk about how you''ve both changed", "signals": ["discusses_future", "expresses_feelings"], "bonus_xp": 8 }
  ]
}'::jsonb
WHERE id = 'maya';
