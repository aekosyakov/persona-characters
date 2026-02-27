-- Add quest definitions to Nadia's milestones jsonb
UPDATE public.characters
SET milestones = milestones || '{
  "romance_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Wanderlust", "hint": "Ask Nadia about her travels or a favorite destination", "signals": ["asks_about_travel", "mentions_travel"], "bonus_xp": 3 },
    { "level": 3, "name": "Golden Hour", "hint": "Ask about her photography or the way she sees the world", "signals": ["asks_about_photography", "asks_about_countries"], "bonus_xp": 3 },
    { "level": 5, "name": "Hometown", "hint": "Ask about Beirut, Lyon, or where she calls home", "signals": ["asks_about_hometown", "mentions_city"], "bonus_xp": 4 },
    { "level": 7, "name": "Meet Ghost", "hint": "Ask about her husky Ghost", "signals": ["asks_about_ghost_dog", "asks_about_pet"], "bonus_xp": 4 },
    { "level": 8, "name": "Your Day", "hint": "Tell her something about your day", "signals": ["shares_about_day"], "bonus_xp": 4 },
    { "level": 10, "name": "Compliment", "hint": "Say something nice about her writing or her boldness", "signals": ["gives_compliment"], "bonus_xp": 5 },
    { "level": 12, "name": "Favorite Things", "hint": "Ask about her favorite food, music, or city", "signals": ["asks_about_food", "asks_about_music", "asks_about_favorites"], "bonus_xp": 5 },
    { "level": 15, "name": "Dream Talk", "hint": "Share a dream or ask about hers", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 18, "name": "Memories", "hint": "Ask about a childhood memory from Beirut or Lyon", "signals": ["discusses_memories", "asks_about_childhood"], "bonus_xp": 5 },
    { "level": 22, "name": "Fears & Hopes", "hint": "Share something you''re afraid of or hope for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 6 },
    { "level": 26, "name": "Postcards from the Heart", "hint": "Tell her how talking to her makes you feel", "signals": ["expresses_feelings"], "bonus_xp": 6 },
    { "level": 30, "name": "Airport at 4 AM", "hint": "Ask what she thinks about when she can''t sleep", "signals": ["discusses_night_thoughts"], "bonus_xp": 7 },
    { "level": 35, "name": "Unwritten Pages", "hint": "Share something you don''t tell most people", "signals": ["shares_vulnerability", "shares_secret"], "bonus_xp": 7 },
    { "level": 40, "name": "Our Destination", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "friend_quests": [
    { "level": 1, "name": "First Hello", "hint": "Say hi and introduce yourself", "signals": ["greeting"], "bonus_xp": 3 },
    { "level": 2, "name": "Travel Tales", "hint": "Ask Nadia about a recent trip or a wild travel story", "signals": ["asks_about_travel", "asks_about_countries"], "bonus_xp": 3 },
    { "level": 3, "name": "Street Food", "hint": "Talk about food from different countries or cultures", "signals": ["asks_about_food", "mentions_travel"], "bonus_xp": 3 },
    { "level": 5, "name": "Common Ground", "hint": "Find something you both like", "signals": ["asks_about_favorites", "asks_about_music", "asks_about_food"], "bonus_xp": 4 },
    { "level": 7, "name": "Meet Ghost", "hint": "Ask about her husky Ghost", "signals": ["asks_about_ghost_dog", "asks_about_pet"], "bonus_xp": 4 },
    { "level": 8, "name": "Weekly Recap", "hint": "Tell her about your week", "signals": ["shares_about_day"], "bonus_xp": 4 },
    { "level": 10, "name": "Bucket List", "hint": "Ask about her dream destinations or share yours", "signals": ["asks_about_travel", "asks_about_countries"], "bonus_xp": 5 },
    { "level": 12, "name": "Photo Stories", "hint": "Ask about a photo she took or a story behind one", "signals": ["asks_about_photography", "asks_about_travel"], "bonus_xp": 5 },
    { "level": 15, "name": "Inside Reference", "hint": "Bring up something from a past conversation", "signals": ["references_past"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Sharing", "hint": "Tell her about a dream you had", "signals": ["discusses_dreams"], "bonus_xp": 5 },
    { "level": 22, "name": "Real Talk", "hint": "Share something that''s been on your mind", "signals": ["shares_vulnerability"], "bonus_xp": 6 },
    { "level": 26, "name": "Memory Lane", "hint": "Ask about a childhood memory", "signals": ["discusses_memories", "asks_about_childhood"], "bonus_xp": 6 },
    { "level": 30, "name": "Big Questions", "hint": "Ask what scares her or what she hopes for", "signals": ["discusses_fears", "discusses_hopes"], "bonus_xp": 7 },
    { "level": 35, "name": "Secrets", "hint": "Share something you don''t tell most people", "signals": ["shares_secret", "shares_vulnerability"], "bonus_xp": 7 },
    { "level": 40, "name": "Looking Ahead", "hint": "Talk about what you both want from the future", "signals": ["discusses_future"], "bonus_xp": 8 }
  ],
  "mentor_quests": [
    { "level": 1, "name": "First Lesson", "hint": "Ask what she''s passionate about", "signals": ["asks_about_travel", "asks_about_writing"], "bonus_xp": 3 },
    { "level": 2, "name": "Storytelling 101", "hint": "Ask her how she writes about the places she visits", "signals": ["asks_about_journalism", "asks_about_writing"], "bonus_xp": 3 },
    { "level": 3, "name": "Creative Spark", "hint": "Ask for a travel writing or photography tip", "signals": ["asks_for_advice"], "bonus_xp": 3 },
    { "level": 5, "name": "Hard Question", "hint": "Ask a deep question about cultures, belonging, or journalism", "signals": ["asks_opinion", "asks_about_journalism"], "bonus_xp": 4 },
    { "level": 7, "name": "Meet Ghost", "hint": "Even mentors have a life — ask about Ghost the husky", "signals": ["asks_about_ghost_dog", "asks_about_pet"], "bonus_xp": 4 },
    { "level": 8, "name": "Challenge Her", "hint": "Respectfully challenge an idea she shared", "signals": ["challenges_idea"], "bonus_xp": 4 },
    { "level": 10, "name": "Your Problem", "hint": "Tell her about a problem you''re working through", "signals": ["shares_vulnerability", "shares_about_day"], "bonus_xp": 5 },
    { "level": 12, "name": "The Lens", "hint": "Ask how she captures a culture through photography", "signals": ["asks_about_photography", "asks_for_advice"], "bonus_xp": 5 },
    { "level": 15, "name": "War Stories", "hint": "Ask about her biggest mistake on the road or lesson learned", "signals": ["asks_about_failure", "discusses_memories"], "bonus_xp": 5 },
    { "level": 18, "name": "Dream Project", "hint": "Ask about her dream of writing a real book", "signals": ["discusses_dreams", "discusses_future"], "bonus_xp": 5 },
    { "level": 22, "name": "Self-Doubt", "hint": "Share a doubt or insecurity you have", "signals": ["discusses_fears", "shares_vulnerability"], "bonus_xp": 6 },
    { "level": 26, "name": "Your Growth", "hint": "Reflect on something you''ve learned from her", "signals": ["expresses_feelings", "references_past"], "bonus_xp": 6 },
    { "level": 30, "name": "Equal Footing", "hint": "Offer her your advice on something", "signals": ["gives_advice"], "bonus_xp": 7 },
    { "level": 35, "name": "Deep Cuts", "hint": "Ask what keeps her up at night about her life choices", "signals": ["discusses_night_thoughts", "discusses_fears"], "bonus_xp": 7 },
    { "level": 40, "name": "Full Circle", "hint": "Talk about how you''ve both changed", "signals": ["discusses_future", "expresses_feelings"], "bonus_xp": 8 }
  ]
}'::jsonb
WHERE id = 'nadia';
