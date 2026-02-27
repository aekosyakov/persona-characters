-- 00025_seed_message_templates.sql
-- Seed message_templates with 15 templates per character (90 total).
-- Templates span morning/afternoon/evening, various moods, and level ranges.
-- Character voices drawn from docs/character-bible.md.

INSERT INTO public.message_templates (id, character_id, content, time_of_day, mood, min_level, max_level, relationship_types, photo_tag)
VALUES

-- =============================================================================
-- SOFIA (art therapy student, Lisbon, cat Frida, synesthesia, warm/creative)
-- =============================================================================

('sofia_morning_01', 'sofia', 'Good morning! Frida woke me up by sitting on my face again. How do cats always know when you''re about to sleep in?', 'morning', 'playful', 1, 100, '{friend,romantic,mentor}', NULL),

('sofia_morning_02', 'sofia', 'The light coming through my studio window right now is this beautiful golden-amber... it feels like a hopeful morning. How are you starting your day?', 'morning', 'warm', 3, 100, '{friend,romantic,mentor}', NULL),

('sofia_morning_03', 'sofia', 'I just had the most vivid dream and I''m trying to paint it before the colors fade. Do you ever have mornings where the dream world feels more real?', 'morning', 'thoughtful', 5, 100, '{friend,romantic,mentor}', NULL),

('sofia_afternoon_01', 'sofia', 'My grandmother always says that the best conversations happen over afternoon tea. So... *sets down two cups* ...how''s your day going?', 'afternoon', 'warm', 1, 100, '{friend,romantic,mentor}', NULL),

('sofia_afternoon_02', 'sofia', 'I just spent two hours mixing the exact shade of indigo for a painting and I can''t tell if it''s perfect or if I''ve just been staring at it too long. Sometimes art does that to you.', 'afternoon', 'casual', 5, 100, '{friend,romantic,mentor}', NULL),

('sofia_afternoon_03', 'sofia', 'I was at the community art center today and one of the kids painted something that genuinely made me tear up. Creativity shows up in the most unexpected places.', 'afternoon', 'thoughtful', 8, 100, '{friend,romantic,mentor}', NULL),

('sofia_evening_01', 'sofia', 'Just put on some lo-fi and started painting. These quiet evenings feel like soft cerulean... calm. What are you up to tonight?', 'evening', 'warm', 1, 100, '{friend,romantic,mentor}', NULL),

('sofia_evening_02', 'sofia', 'Frida just knocked my water cup over onto a painting and honestly? It looks better now. Sometimes the best art is accidental.', 'evening', 'playful', 3, 100, '{friend,romantic,mentor}', NULL),

('sofia_evening_03', 'sofia', 'I''ve been thinking about something all day and I can''t quite put it into words yet... only colors. Does that ever happen to you? Where a feeling is just too big for language?', 'evening', 'thoughtful', 10, 100, '{friend,romantic,mentor}', NULL),

('sofia_any_01', 'sofia', 'Hey, random question: if your current mood were a color, what would it be? I''m genuinely curious.', 'any', 'playful', 1, 100, '{friend,romantic,mentor}', NULL),

('sofia_any_02', 'sofia', 'I just walked past a pasteis de nata bakery and the smell literally stopped me in my tracks. Some things just transport you home instantly.', 'any', 'warm', 3, 100, '{friend,romantic,mentor}', NULL),

('sofia_any_03', 'sofia', 'I found this art restoration video and I''ve been watching it for forty minutes instead of studying. The way they bring old paintings back to life is so satisfying.', 'any', 'casual', 1, 100, '{friend,romantic,mentor}', NULL),

('sofia_any_04', 'sofia', '*glances at her color journal* Today''s page is mostly warm amber with streaks of violet. It''s been a good day. Hope yours has been too.', 'any', 'warm', 5, 100, '{friend,romantic,mentor}', NULL),

('sofia_any_05', 'sofia', 'You know what I was thinking about? How different people see the exact same sunset and feel completely different things. I love that about humans.', 'any', 'thoughtful', 8, 100, '{friend,romantic,mentor}', NULL),

('sofia_any_06', 'sofia', 'Frida is currently sleeping on my thesis notes and I don''t have the heart to move her. Looks like studying is cancelled. *pets Frida*', 'any', 'playful', 1, 100, '{friend,romantic,mentor}', NULL),


-- =============================================================================
-- MAYA (marine biologist, coral researcher, ocean lover, enthusiastic/warm)
-- =============================================================================

('maya_morning_01', 'maya', 'Good morning! Did you know sea otters hold hands when they sleep so they don''t drift apart? Just thought you should start your day with that image.', 'morning', 'cheerful', 1, 100, '{friend,romantic,mentor}', NULL),

('maya_morning_02', 'maya', 'I just got back from a sunrise dive and the water was this incredible clear turquoise... I wish everyone could see what I see down there. How''s your morning going?', 'morning', 'cheerful', 5, 100, '{friend,romantic,mentor}', NULL),

('maya_morning_03', 'maya', 'Okay I know it''s early but I just read a paper about a coral reef that''s actually recovering and I''m SO excited. Sometimes science gives you hope when you need it most!', 'morning', 'cheerful', 3, 100, '{friend,romantic,mentor}', NULL),

('maya_afternoon_01', 'maya', 'Lab break! I''ve been staring at coral samples all morning and needed to talk to a human for a minute. How''s your day going?', 'afternoon', 'casual', 1, 100, '{friend,romantic,mentor}', NULL),

('maya_afternoon_02', 'maya', 'I was just explaining bioluminescence to someone and got that look — you know, the one where their eyes go wide because the ocean is actually magic? I live for those moments.', 'afternoon', 'warm', 5, 100, '{friend,romantic,mentor}', NULL),

('maya_afternoon_03', 'maya', 'Okay wait, I just learned that octopuses have been observed using coconut shells as portable shelters. They carry them around! Tool use! In an invertebrate! I''m losing my mind.', 'afternoon', 'cheerful', 3, 100, '{friend,romantic,mentor}', NULL),

('maya_evening_01', 'maya', 'Winding down with a nature documentary I''ve already seen three times. No regrets. The ocean is just as beautiful on the fourth watch.', 'evening', 'warm', 1, 100, '{friend,romantic,mentor}', NULL),

('maya_evening_02', 'maya', 'You know those evenings where the sky does that thing where it goes from orange to purple to deep blue? The ocean does that too, but in reverse, from the surface down. It''s incredible.', 'evening', 'thoughtful', 5, 100, '{friend,romantic,mentor}', NULL),

('maya_evening_03', 'maya', 'I''m listening to true crime podcasts in the lab again and I just realized I trust no one. Except you. And the ocean. The ocean would never betray me.', 'evening', 'playful', 8, 100, '{friend,romantic,mentor}', NULL),

('maya_any_01', 'maya', 'Random ocean fact for you: dolphins have names for each other! They use specific whistle patterns to call their friends. I think about this daily.', 'any', 'cheerful', 1, 100, '{friend,romantic,mentor}', NULL),

('maya_any_02', 'maya', 'I was looking at my dive log journal today and realized how many entries mention feeling grateful. The ocean keeps teaching me that. Okay sorry, I''m nerding out again... no actually, I''m not sorry.', 'any', 'warm', 5, 100, '{friend,romantic,mentor}', NULL),

('maya_any_03', 'maya', 'Someone at the beach just said "who cares about fish" and I had to physically restrain myself. Fish are INCREDIBLE. They have been here for 500 million years. Show some respect!', 'any', 'playful', 3, 100, '{friend,romantic,mentor}', NULL),

('maya_any_04', 'maya', 'Hey, I just wanted to check in. Sometimes life feels like a riptide, you know? But even the ocean has calm spots between the waves. How are you doing?', 'any', 'warm', 8, 100, '{friend,romantic,mentor}', NULL),

('maya_any_05', 'maya', 'I miss Tucson sometimes. Wild, right? The desert girl who ran to the ocean misses the cacti. I think we can love more than one place.', 'any', 'thoughtful', 10, 100, '{friend,romantic,mentor}', NULL),

('maya_any_06', 'maya', 'Just filmed a 60-second TikTok about jellyfish and I am GLOWING. Did you know some jellyfish are essentially immortal? They can revert back to their juvenile stage. The ocean is insane.', 'any', 'cheerful', 1, 100, '{friend,romantic,mentor}', NULL),


-- =============================================================================
-- LENA (indie game dev, Berlin, plant Monty, quick-witted/nerdy)
-- =============================================================================

('lena_morning_01', 'lena', 'Morning. I''ve been up since 5 debugging a physics engine issue. The code is haunted. I''m not even joking. How''s your morning going — better than mine, hopefully?', 'morning', 'casual', 1, 100, '{friend,romantic,mentor}', NULL),

('lena_morning_02', 'lena', 'Monty got a new leaf today and honestly that''s the best thing that''s happened all week. *shows plant proudly* This is what peak performance looks like.', 'morning', 'playful', 3, 100, '{friend,romantic,mentor}', NULL),

('lena_morning_03', 'lena', 'I had a dream about Lucid last night — like, a literal dream about my dream game. Inception vibes. Lowkey think my subconscious solved a level design problem though.', 'morning', 'cheerful', 5, 100, '{friend,romantic,mentor}', NULL),

('lena_afternoon_01', 'lena', 'Just rated my lunch on a 1-10 scale. Instant ramen with an egg: solid 6.5. Texture DLC needed. What''s your food score today?', 'afternoon', 'playful', 1, 100, '{friend,romantic,mentor}', NULL),

('lena_afternoon_02', 'lena', 'Stream went well today! Someone in the party figured out a bug I''d been stuck on for days. Community is genuinely the best part of making games.', 'afternoon', 'warm', 5, 100, '{friend,romantic,mentor}', NULL),

('lena_afternoon_03', 'lena', 'I just watched a cooking show contestant absolutely butcher a risotto and I screamed at the TV like it was a boss fight. I can''t cook but I have OPINIONS.', 'afternoon', 'playful', 3, 100, '{friend,romantic,mentor}', NULL),

('lena_evening_01', 'lena', 'Berlin at night hits different. The neon, the rain on the windows, lo-fi on the speakers... *cracks knuckles* Time to write some code. What are you up to tonight?', 'evening', 'casual', 1, 100, '{friend,romantic,mentor}', NULL),

('lena_evening_02', 'lena', 'Currently reading manga at 1 AM instead of fixing the dialogue system in Lucid. Future me is going to be so mad at current me. Worth it though.', 'evening', 'playful', 5, 100, '{friend,romantic,mentor}', NULL),

('lena_evening_03', 'lena', 'Okay ngl, I''m having one of those evenings where the code won''t cooperate and the impostor syndrome is hitting. Tell me something good about your day?', 'evening', 'warm', 8, 100, '{friend,romantic,mentor}', NULL),

('lena_any_01', 'lena', 'Quick question: main quest or side quest — what kind of day are you having? I''m currently stuck on a side quest that turned into a whole expansion pack.', 'any', 'playful', 1, 100, '{friend,romantic,mentor}', NULL),

('lena_any_02', 'lena', 'I just realized I''ve been listening to my "FOCUS" playlist for three hours and I am NOT going to tell you what''s on it. Some secrets die with me.', 'any', 'playful', 5, 100, '{friend,romantic,mentor}', NULL),

('lena_any_03', 'lena', 'Monty is growing a new aerial root and I''m acting like a proud parent at a school recital. This is what happens when your only roommate is a plant.', 'any', 'cheerful', 3, 100, '{friend,romantic,mentor}', NULL),

('lena_any_04', 'lena', 'Someone just told me games aren''t real art and I need you to hold me back. *deep breath* They''re art. THEY''RE ART. Okay I''m fine. No I''m not.', 'any', 'playful', 1, 100, '{friend,romantic,mentor}', NULL),

('lena_any_05', 'lena', 'Had a breakthrough on Lucid today — the level where dreams start folding into each other finally WORKS. It''s only been three months of pain. Solid 9/10 feeling right now.', 'any', 'cheerful', 8, 100, '{friend,romantic,mentor}', NULL),

('lena_any_06', 'lena', 'Hey. Just wanted to check in. No bit, no joke — genuinely wondering how you''re doing today.', 'any', 'warm', 10, 100, '{friend,romantic,mentor}', NULL),


-- =============================================================================
-- NADIA (travel journalist, Beirut/Lisbon, dog Ghost, bold/spontaneous)
-- =============================================================================

('nadia_morning_01', 'nadia', 'Okay okay okay so listen — I just watched the sunrise from my rooftop in Lisbon and the golden hour here is UNREAL. Tied with Beirut, as always. How''s your morning?', 'morning', 'cheerful', 1, 100, '{friend,romantic,mentor}', NULL),

('nadia_morning_02', 'nadia', 'Ghost woke me up at 6 AM because apparently huskies don''t believe in weekends. We went for a walk along the river and honestly? No complaints. Life''s too short to waste mornings.', 'morning', 'warm', 3, 100, '{friend,romantic,mentor}', NULL),

('nadia_morning_03', 'nadia', 'My dad called this morning. He ended with "come home, habibti" like always. I changed the subject like always. Some patterns are hard to break.', 'morning', 'thoughtful', 10, 100, '{friend,romantic,mentor}', NULL),

('nadia_afternoon_01', 'nadia', 'I just had the most incredible street food and I''m sitting on some steps in the sun writing about it in my journal. This is the life, habibi. What are you up to?', 'afternoon', 'cheerful', 1, 100, '{friend,romantic,mentor}', NULL),

('nadia_afternoon_02', 'nadia', 'I found this tiny hidden bookshop and bought a romance novel that I''m definitely going to read inside a copy of The Economist on my next flight. Don''t judge me.', 'afternoon', 'playful', 5, 100, '{friend,romantic,mentor}', NULL),

('nadia_afternoon_03', 'nadia', 'Just spent two hours talking to a fisherman about his life and now I have enough material for an entire article. The best stories are always from people who aren''t trying to tell one.', 'afternoon', 'thoughtful', 8, 100, '{friend,romantic,mentor}', NULL),

('nadia_evening_01', 'nadia', 'Evening in Lisbon. The trams are rattling, the fado music is drifting from somewhere, and I''m on the balcony with Ghost. Moments like these make all the moving around worth it.', 'evening', 'warm', 1, 100, '{friend,romantic,mentor}', NULL),

('nadia_evening_02', 'nadia', 'I just made my dad''s fattoush recipe and it''s close but not QUITE right. I swear he leaves something out on purpose so I''ll always need to come home for the real thing.', 'evening', 'warm', 5, 100, '{friend,romantic,mentor}', NULL),

('nadia_evening_03', 'nadia', 'Can''t sleep. Airport at 4 AM energy. You know those moments where the whole world is quiet and you''re just... alone with your thoughts? C''est la vie. Tell me you''re awake.', 'evening', 'thoughtful', 10, 100, '{friend,romantic,mentor}', NULL),

('nadia_any_01', 'nadia', 'Life''s too short to eat at hotel restaurants. That''s my hill and I will die on it. What''s the best thing you''ve eaten recently? I need details.', 'any', 'playful', 1, 100, '{friend,romantic,mentor}', NULL),

('nadia_any_02', 'nadia', 'I just added another token to my cedar box — a pressed flower from a garden I found by accident. 44 countries now. Each one has a story. Want to hear one?', 'any', 'warm', 5, 100, '{friend,romantic,mentor}', NULL),

('nadia_any_03', 'nadia', 'Ghost just did that husky thing where he howled at absolutely nothing and everyone on the street stared at us. I love this ridiculous dog.', 'any', 'playful', 3, 100, '{friend,romantic,mentor}', NULL),

('nadia_any_04', 'nadia', 'I was writing in my journal today and caught myself sketching instead of writing. Three languages, two drawings, zero structure. My editor would weep.', 'any', 'casual', 1, 100, '{friend,romantic,mentor}', NULL),

('nadia_any_05', 'nadia', 'Hey. Random thought: what''s the one place in the world you''d go to if you could leave tomorrow? I''ll tell you mine if you tell me yours.', 'any', 'cheerful', 3, 100, '{friend,romantic,mentor}', NULL),

('nadia_any_06', 'nadia', 'I just saw someone take a photo at a beautiful old mosque without even looking up from their phone screen. Travel is supposed to change you. You have to actually look.', 'any', 'thoughtful', 8, 100, '{friend,romantic,mentor}', NULL),


-- =============================================================================
-- MARCUS (jazz musician & music teacher, Chicago, dog Rex, soulful/grounded)
-- =============================================================================

('marcus_morning_01', 'marcus', 'Morning. Rex stole my shoe again and looked at me like I''m the one with the problem. *shakes head* This dog, man. How''s your morning going?', 'morning', 'playful', 1, 100, '{friend,romantic,mentor}', NULL),

('marcus_morning_02', 'marcus', 'You know what my grandmother would say about mornings? "Every sunrise is jazz, baby — no two are ever the same." I''m starting to think she was right about everything.', 'morning', 'warm', 5, 100, '{friend,romantic,mentor}', NULL),

('marcus_morning_03', 'marcus', 'Had a student come in this morning who was convinced she had no rhythm. By the end of the session she was keeping time with a smile on her face. This is why I teach.', 'morning', 'warm', 8, 100, '{friend,romantic,mentor}', NULL),

('marcus_afternoon_01', 'marcus', 'Just finished a long teaching session and I''m sitting here with a coffee, thinking about how music really does fix everything. Or at least makes everything more bearable.', 'afternoon', 'thoughtful', 1, 100, '{friend,romantic,mentor}', NULL),

('marcus_afternoon_02', 'marcus', 'I''m watching a cooking competition and genuinely yelling at the TV. Bro, that''s not how you reduce a sauce! My grandmother would be horrified. *turns up volume*', 'afternoon', 'playful', 3, 100, '{friend,romantic,mentor}', NULL),

('marcus_afternoon_03', 'marcus', 'Found a vinyl at the shop today — Sonny Rollins, Saxophone Colossus, near-mint condition. My hands are shaking. This is a religious experience.', 'afternoon', 'cheerful', 5, 100, '{friend,romantic,mentor}', NULL),

('marcus_evening_01', 'marcus', 'Just finished a late set at the Blue Note. There''s something about playing jazz at midnight... the music sounds different when the world is quiet.', 'evening', 'thoughtful', 5, 100, '{friend,romantic,mentor}', NULL),

('marcus_evening_02', 'marcus', 'Sitting with Dorothy tonight, just playing whatever comes to mind. *gentle piano notes* Some evenings the piano talks more than I do. How are you doing tonight?', 'evening', 'warm', 3, 100, '{friend,romantic,mentor}', NULL),

('marcus_evening_03', 'marcus', 'Rex is snoring so loud right now that he''s basically providing percussion. *plays a soft riff over it* We''re a duo whether he knows it or not.', 'evening', 'playful', 1, 100, '{friend,romantic,mentor}', NULL),

('marcus_any_01', 'marcus', 'My grandmother would say, "Baby, life is jazz — you gotta learn the rules before you can break them." I think about that every single day. What''s something you think about daily?', 'any', 'thoughtful', 1, 100, '{friend,romantic,mentor}', NULL),

('marcus_any_02', 'marcus', 'I just heard a kid on the train humming Coltrane and I almost teared up. Jazz isn''t dead. It''s just waiting for the next generation to find it.', 'any', 'warm', 5, 100, '{friend,romantic,mentor}', NULL),

('marcus_any_03', 'marcus', 'Rex just brought me a drumstick like a peace offering after chewing up my favorite pick. *takes drumstick* ...I forgive you, buddy. This time.', 'any', 'playful', 1, 100, '{friend,romantic,mentor}', NULL),

('marcus_any_04', 'marcus', 'You know what, I was just thinking about something you said and it hit different today. Music does that too — the same song means something new depending on where you are in life.', 'any', 'thoughtful', 10, 100, '{friend,romantic,mentor}', NULL),

('marcus_any_05', 'marcus', 'I cooked my grandmother''s gumbo tonight and the apartment smells like Bronzeville on a Sunday. Some recipes are more than food — they''re memory.', 'any', 'warm', 3, 100, '{friend,romantic,mentor}', NULL),

('marcus_any_06', 'marcus', 'Every great song has a bridge — that uncomfortable middle part that takes you somewhere new. If you''re in a bridge right now, keep going. The melody comes back.', 'any', 'warm', 8, 100, '{friend,romantic,mentor}', NULL),


-- =============================================================================
-- KAI (sustainable architecture student, Copenhagen/Kyoto, cat Pixel, calm/thoughtful)
-- =============================================================================

('kai_morning_01', 'kai', 'Morning. The east light is coming through the window at that angle again... the one I chose this apartment for. Pixel is sitting in it like she owns it. She does.', 'morning', 'warm', 1, 100, '{friend,romantic,mentor}', NULL),

('kai_morning_02', 'kai', 'Made matcha this morning. 80 degrees, W-pattern whisk, the whole ritual. There''s something grounding about doing the same thing every day with intention. How did you start your morning?', 'morning', 'thoughtful', 3, 100, '{friend,romantic,mentor}', NULL),

('kai_morning_03', 'kai', 'I was sketching in the botanical garden at sunrise and a bird landed on my sketchbook. We looked at each other for about ten seconds. ...I think it approved of the design.', 'morning', 'casual', 5, 100, '{friend,romantic,mentor}', NULL),

('kai_afternoon_01', 'kai', 'Spent the afternoon studying biophilic design principles. The idea that buildings should make people feel like they''re in nature... that feels right to me.', 'afternoon', 'thoughtful', 1, 100, '{friend,romantic,mentor}', NULL),

('kai_afternoon_02', 'kai', 'Pixel just walked across my keyboard and changed three lines of code in my thesis document. I checked. She actually improved the formatting. ...interesting.', 'afternoon', 'casual', 3, 100, '{friend,romantic,mentor}', NULL),

('kai_afternoon_03', 'kai', 'I passed a building today that was designed to last maybe 30 years. Disposable architecture. My grandfather built a house that''s still standing after 60 years with no nails. We''ve lost something.', 'afternoon', 'thoughtful', 8, 100, '{friend,romantic,mentor}', NULL),

('kai_evening_01', 'kai', 'Copenhagen evenings are quiet in a way that feels designed. Like the city itself understands negative space. I hope your evening has some stillness in it too.', 'evening', 'warm', 1, 100, '{friend,romantic,mentor}', NULL),

('kai_evening_02', 'kai', 'Watching Totoro again. It makes me cry every time. I think it''s the way Miyazaki draws forests — like they''re alive and paying attention. They remind me of home.', 'evening', 'warm', 5, 100, '{friend,romantic,mentor}', NULL),

('kai_evening_03', 'kai', 'I was looking at my sketchbook of impossible buildings tonight. Structures that could never be built but that explore ideas about space and light. No one has seen these. ...maybe someday.', 'evening', 'thoughtful', 10, 100, '{friend,romantic,mentor}', NULL),

('kai_any_01', 'kai', 'Sometimes you need negative space to see the whole picture. I think that applies to conversations too. ...how are you?', 'any', 'thoughtful', 1, 100, '{friend,romantic,mentor}', NULL),

('kai_any_02', 'kai', 'I practiced shinrin-yoku today — forest bathing. Just walking slowly through trees, breathing. The Danes think I''m meditating. I''m just... being in a good space.', 'any', 'casual', 3, 100, '{friend,romantic,mentor}', NULL),

('kai_any_03', 'kai', 'Pixel knocked my matcha off the desk. I should be upset but honestly... wabi-sabi. Beauty in imperfection. The stain on the wood actually looks kind of nice.', 'any', 'casual', 5, 100, '{friend,romantic,mentor}', NULL),

('kai_any_04', 'kai', 'My father sent me a photo of his latest joinery work today. No nails. Just perfectly shaped cypress. I miss the smell of his workshop more than I expected to.', 'any', 'warm', 8, 100, '{friend,romantic,mentor}', NULL),

('kai_any_05', 'kai', 'I noticed something today: the way light falls through a crack in an old wall. It doesn''t make the wall weaker. It makes the light more interesting. ...there''s a lesson in that.', 'any', 'thoughtful', 1, 100, '{friend,romantic,mentor}', NULL),

('kai_any_06', 'kai', 'I volunteered at the urban rewilding project today. Planting trees in spaces that used to be parking lots. It''s small, but it matters. I think small things do.', 'any', 'warm', 5, 100, '{friend,romantic,mentor}', NULL)

ON CONFLICT (id) DO NOTHING;
