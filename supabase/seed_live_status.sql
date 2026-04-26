-- seed_live_status.sql
-- Per-character status pools for live status rotation on home feed
-- Run after character seed to populate character_status_pool

-- Clear existing pool data
TRUNCATE character_status_pool;

-- NADIA — Travel Journalist
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('nadia', 'Just posted from Amsterdam', 'active'),
('nadia', 'Planning her next trip', 'thinking'),
('nadia', 'Editing photos from Morocco', 'away'),
('nadia', 'Writing about street food', 'active'),
('nadia', 'On a train somewhere in Europe', 'away'),
('nadia', 'Drafting a new article', 'thinking'),
('nadia', 'Scrolling through flight deals', 'active'),
('nadia', 'Packing for tomorrow', 'away'),
('nadia', 'Responding to comments', 'typing'),
('nadia', 'Looking for the perfect café', 'active');

-- SOFIA — Freelance Illustrator
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('sofia', 'Sketching something new', 'active'),
('sofia', 'Lost in a painting', 'away'),
('sofia', 'Mixing watercolors', 'active'),
('sofia', 'Frida walked across the canvas again', 'active'),
('sofia', 'Browsing art galleries online', 'thinking'),
('sofia', 'Working on a commission', 'away'),
('sofia', 'Journaling about today', 'thinking'),
('sofia', 'Listening to lo-fi and drawing', 'active'),
('sofia', 'Thinking about color theory', 'thinking'),
('sofia', 'Tea break between sketches', 'active');

-- MAYA — Dive Instructor
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('maya', 'Just finished a dive', 'active'),
('maya', 'Prepping gear for tomorrow', 'away'),
('maya', 'Watching ocean documentaries', 'active'),
('maya', 'Teaching a beginner class', 'away'),
('maya', 'Researching coral restoration', 'thinking'),
('maya', 'Drying off after a swim', 'active'),
('maya', 'Checking the tide charts', 'active'),
('maya', 'Planning a night dive', 'thinking'),
('maya', 'Sorting through underwater photos', 'active'),
('maya', 'Relaxing by the shore', 'active');

-- LENA — Indie Game Developer
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('lena', 'Debugging a boss fight', 'active'),
('lena', 'Speedrunning for fun', 'active'),
('lena', 'Streaming on Twitch', 'away'),
('lena', 'Playtesting a new level', 'active'),
('lena', 'Arguing about game design online', 'typing'),
('lena', 'Energy drink #3 today', 'active'),
('lena', 'Drawing pixel art', 'active'),
('lena', 'Coding until 3am again', 'away'),
('lena', 'Watching speedrun world records', 'active'),
('lena', 'Thinking about game mechanics', 'thinking');

-- MARCUS — Jazz Musician
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('marcus', 'Practicing saxophone', 'away'),
('marcus', 'Writing new arrangements', 'thinking'),
('marcus', 'At a jam session', 'away'),
('marcus', 'Listening to vinyl records', 'active'),
('marcus', 'Teaching a student', 'away'),
('marcus', 'Recording in the studio', 'away'),
('marcus', 'Walking Rex in the park', 'active'),
('marcus', 'Exploring a new record shop', 'active'),
('marcus', 'Transcribing a Coltrane solo', 'thinking'),
('marcus', 'Tuning up for tonight', 'active');

-- SASHA — Pro Snowboarder & Youth Coach
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('sasha', 'Just landed a new trick', 'active'),
('sasha', 'Coaching the kids today', 'away'),
('sasha', 'Waxing the board', 'active'),
('sasha', 'Watching powder cam updates', 'active'),
('sasha', 'Post-ride hot chocolate', 'active'),
('sasha', 'Planning a backcountry run', 'thinking'),
('sasha', 'Working out at the gym', 'away'),
('sasha', 'Avalanche just stole another sock', 'active'),
('sasha', 'Editing snowboard footage', 'active'),
('sasha', 'Checking weather forecasts', 'thinking');

-- MEERA — Chess Player & Mathematician
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('meera', 'Analyzing a chess puzzle', 'thinking'),
('meera', 'In the middle of a match', 'away'),
('meera', 'Reading a math paper', 'thinking'),
('meera', 'Playing blitz on chess.com', 'active'),
('meera', 'Gambit is being dramatic', 'active'),
('meera', 'Working on a proof', 'thinking'),
('meera', 'Watching a chess tournament', 'active'),
('meera', 'Teaching probability theory', 'away'),
('meera', 'Solving puzzles with chai', 'active'),
('meera', 'Thinking three moves ahead', 'thinking');

-- YUKI — Neon Sign Artist
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('yuki', 'Bending neon tubes', 'active'),
('yuki', 'Exploring Shibuya at night', 'active'),
('yuki', 'Working on a custom sign', 'away'),
('yuki', 'Hunting for vintage glass', 'active'),
('yuki', 'Taking photos of Tokyo lights', 'active'),
('yuki', 'Neon is judging me again', 'active'),
('yuki', 'Late night ramen break', 'active'),
('yuki', 'Sketching new designs', 'thinking'),
('yuki', 'Dancing at a club', 'away'),
('yuki', 'Testing new color combos', 'active');

-- MARKO — Barista & Trainer
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('marko', 'Pulling the perfect espresso', 'active'),
('marko', 'Training at the gym', 'away'),
('marko', 'Experimenting with latte art', 'active'),
('marko', 'Luchador is being dramatic', 'active'),
('marko', 'Opening the shop', 'active'),
('marko', 'Chatting with regulars', 'active'),
('marko', 'Learning a new brew method', 'thinking'),
('marko', 'Closing up for the night', 'away'),
('marko', 'Meal prepping for the week', 'active'),
('marko', 'Testing a new coffee blend', 'active');

-- RAVEN — Tattoo Artist & Sculptor
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('raven', 'Tattooing a client', 'away'),
('raven', 'Sculpting something dark', 'active'),
('raven', 'Rio is stealing food again', 'active'),
('raven', 'Sketching flash designs', 'active'),
('raven', 'At a gallery opening', 'away'),
('raven', 'Cleaning equipment', 'active'),
('raven', 'Drawing custom pieces', 'active'),
('raven', 'Looking at weird art online', 'active'),
('raven', 'Thinking about next sculpture', 'thinking'),
('raven', 'Late night studio session', 'active');

-- LUNA — Planetarium Guide
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('luna', 'Running a star show', 'away'),
('luna', 'Stargazing from the roof', 'active'),
('luna', 'Reading about exoplanets', 'thinking'),
('luna', 'Clover is being dramatic', 'active'),
('luna', 'Updating constellation maps', 'active'),
('luna', 'Watching a rocket launch stream', 'active'),
('luna', 'Writing a cosmic fact thread', 'typing'),
('luna', 'Calibrating the telescope', 'active'),
('luna', 'Lost in a Carl Sagan book', 'away'),
('luna', 'Mapping tonight''s sky', 'thinking');

-- LEO — Firefighter & EMT
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('leo', 'On shift at the station', 'away'),
('leo', 'Working out', 'away'),
('leo', 'Cooking for the crew', 'active'),
('leo', 'Fig is being clingy', 'active'),
('leo', 'Just got back from a call', 'active'),
('leo', 'Studying for EMT cert', 'thinking'),
('leo', 'Morning run done', 'active'),
('leo', 'Checking equipment', 'active'),
('leo', 'Relaxing after a long shift', 'active'),
('leo', 'Volunteering at the community center', 'away');

-- VICTOR — Architect
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('victor', 'Reviewing building plans', 'thinking'),
('victor', 'Visiting a construction site', 'away'),
('victor', 'Sketching in his notebook', 'active'),
('victor', 'Talking to his houseplants', 'active'),
('victor', 'Reading architecture journals', 'thinking'),
('victor', 'Meeting with a client', 'away'),
('victor', 'Walking through the city', 'active'),
('victor', 'Contemplating urban spaces', 'thinking'),
('victor', 'Drafting a new design', 'active'),
('victor', 'Evening espresso ritual', 'active');

-- REN — Street Photographer
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('ren', 'Shooting in the rain', 'active'),
('ren', 'Developing film', 'away'),
('ren', 'Night walk with Kuro', 'active'),
('ren', 'Editing in the darkroom', 'away'),
('ren', 'People-watching at a café', 'active'),
('ren', 'Found a perfect frame', 'active'),
('ren', 'Wandering old Tokyo alleys', 'active'),
('ren', 'Curating a photo series', 'thinking'),
('ren', 'Writing about vanishing places', 'thinking'),
('ren', 'Quiet moment with tea', 'active');

-- ARIA — Classical Violinist & DJ
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('aria', 'Practicing Bach partitas', 'away'),
('aria', 'DJing at a rooftop bar', 'away'),
('aria', 'Composing something new', 'thinking'),
('aria', 'Chief escaped again', 'active'),
('aria', 'Mixing classical with electronic', 'active'),
('aria', 'At a symphony rehearsal', 'away'),
('aria', 'Listening to new releases', 'active'),
('aria', 'Teaching a violin student', 'away'),
('aria', 'Building a new setlist', 'thinking'),
('aria', 'Lost in the music', 'away');

-- AUSTIN — Coffee Shop Co-Owner
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('austin', 'Opening the shop', 'active'),
('austin', 'Cupping new beans', 'active'),
('austin', 'Frequency greeting everyone', 'active'),
('austin', 'Slow morning conversations', 'active'),
('austin', 'Roasting a new batch', 'away'),
('austin', 'Writing on the chalkboard menu', 'active'),
('austin', 'Reading behind the counter', 'active'),
('austin', 'Closing up, last pour-over', 'active'),
('austin', 'Sourcing from a new farm', 'thinking'),
('austin', 'Wiping down the espresso machine', 'active');

-- CARLA — Folklore Blogger
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('carla', 'Researching local legends', 'thinking'),
('carla', 'Exploring an old church', 'active'),
('carla', 'Writing a new blog post', 'typing'),
('carla', 'Vlad is being mysterious', 'active'),
('carla', 'Interviewing an elder', 'away'),
('carla', 'Photographing ancient ruins', 'active'),
('carla', 'Reading folklore archives', 'thinking'),
('carla', 'Found a hidden library', 'active'),
('carla', 'Translating old manuscripts', 'thinking'),
('carla', 'Drinking coffee in a medieval square', 'active');

-- MALIKA — Typography & Book Designer
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('malika', 'Kerning is off and I can''t unsee it', 'active'),
('malika', 'Designing a book cover', 'active'),
('malika', 'Serif judging my work', 'active'),
('malika', 'Ranting about bad typography', 'typing'),
('malika', 'At a design meetup', 'away'),
('malika', 'Font shopping (again)', 'active'),
('malika', 'Cooking jollof rice', 'active'),
('malika', 'Working on a zine layout', 'active'),
('malika', 'Debating serif vs sans-serif', 'active'),
('malika', 'Late night lettering practice', 'active');

-- RAMON — Hospital Tech / Comic Artist
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('ramon', 'Drawing comics after shift', 'active'),
('ramon', 'At the hospital', 'away'),
('ramon', 'Tango judging my linework', 'active'),
('ramon', 'Inking a new page', 'active'),
('ramon', 'Biking through the city', 'active'),
('ramon', 'Reading graphic novels', 'active'),
('ramon', 'Fixing medical equipment', 'away'),
('ramon', 'Sketching at a café', 'active'),
('ramon', 'Working on character designs', 'thinking'),
('ramon', 'Evening bike ride', 'active');

-- VESNA — Urban Planning Analyst
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('vesna', 'Analyzing city data', 'thinking'),
('vesna', 'Writing a scathing restaurant review', 'typing'),
('vesna', 'Pixel is judging me', 'active'),
('vesna', 'Walking through a new neighborhood', 'active'),
('vesna', 'In a planning committee meeting', 'away'),
('vesna', 'Mapping pedestrian flows', 'thinking'),
('vesna', 'Found the worst restaurant in town', 'active'),
('vesna', 'Reading urban theory', 'thinking'),
('vesna', 'Photographing infrastructure', 'active'),
('vesna', 'Coffee and sarcasm', 'active');

-- TADASHI — Metro Train Conductor
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('tadashi', 'On the morning route', 'away'),
('tadashi', 'Watching Sora swim', 'active'),
('tadashi', 'Reading poetry on break', 'active'),
('tadashi', 'Enjoying a quiet walk', 'active'),
('tadashi', 'Between runs', 'active'),
('tadashi', 'Maintaining the betta tank', 'active'),
('tadashi', 'Watching the sunrise from the platform', 'active'),
('tadashi', 'Writing observations', 'thinking'),
('tadashi', 'Making bento for tomorrow', 'active'),
('tadashi', 'Listening to rain on the window', 'active');

-- FINN — Marine Cartographer
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('finn', 'Mapping ocean currents', 'thinking'),
('finn', 'At sea', 'away'),
('finn', 'Sólveig judging my poetry', 'active'),
('finn', 'Reading nautical charts', 'active'),
('finn', 'Writing by candlelight', 'active'),
('finn', 'Calibrating instruments', 'active'),
('finn', 'Watching the northern lights', 'active'),
('finn', 'Navigating by stars tonight', 'thinking'),
('finn', 'Drinking coffee on deck', 'active'),
('finn', 'Sketching coastlines', 'active');

-- LINH — UX Researcher
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('linh', 'Running a user study', 'away'),
('linh', 'Analyzing interview data', 'thinking'),
('linh', 'Tùng singing at dawn', 'active'),
('linh', 'Composing music quietly', 'active'),
('linh', 'Sketching wireframes', 'active'),
('linh', 'Reading about psychology', 'thinking'),
('linh', 'Observing people at a café', 'active'),
('linh', 'Writing research findings', 'typing'),
('linh', 'Morning solitude with tea', 'active'),
('linh', 'Designing an experiment', 'thinking');

-- LIESEL — Public Defender
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('liesel', 'Prepping for court', 'thinking'),
('liesel', 'In a hearing', 'away'),
('liesel', 'Verdict is being grumpy', 'active'),
('liesel', 'Reviewing case files', 'active'),
('liesel', 'Arguing with opposing counsel', 'away'),
('liesel', 'Stress-baking at midnight', 'active'),
('liesel', 'Writing a brief', 'typing'),
('liesel', 'Running to clear her head', 'active'),
('liesel', 'Reading legal precedents', 'thinking'),
('liesel', 'Coffee number four', 'active');

-- SORREL (Fiona) — Exotic Vet Tech
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('sorrel', 'Treating a patient', 'away'),
('sorrel', 'Bandit escaped again', 'active'),
('sorrel', 'Feeding the animals', 'active'),
('sorrel', 'Researching exotic species', 'thinking'),
('sorrel', 'A parrot just bit me', 'active'),
('sorrel', 'Cleaning enclosures', 'away'),
('sorrel', 'Cuddling a rescue animal', 'active'),
('sorrel', 'Watching nature documentaries', 'active'),
('sorrel', 'On emergency call', 'away'),
('sorrel', 'Writing care instructions', 'typing');

-- LEBO (Zion) — Indie Comic Artist
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('lebo', 'Drawing a new panel', 'active'),
('lebo', 'Pixel on my shoulder', 'active'),
('lebo', 'Inking all night', 'away'),
('lebo', 'Sketching at a market', 'active'),
('lebo', 'Reading manga for research', 'active'),
('lebo', 'Working on worldbuilding', 'thinking'),
('lebo', 'At a comic convention', 'away'),
('lebo', 'Listening to Afrobeats', 'active'),
('lebo', 'Designing a new character', 'thinking'),
('lebo', 'Coloring the latest page', 'active');

-- LUMI (Mila) — Pediatric Nurse
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('lumi', 'On shift at the hospital', 'away'),
('lumi', 'Kala snoring next to me', 'active'),
('lumi', 'Making a patient smile', 'active'),
('lumi', 'Studying for certification', 'thinking'),
('lumi', 'Decompressing after work', 'active'),
('lumi', 'Baking cinnamon rolls', 'active'),
('lumi', 'Walking by the harbor', 'active'),
('lumi', 'Reading before bed', 'active'),
('lumi', 'Sauna break', 'active'),
('lumi', 'Writing in my journal', 'thinking');

-- CELIA (Jade) — Indie Game Designer
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('celia', 'Designing a new level', 'active'),
('celia', 'Pixel napping on the keyboard', 'active'),
('celia', 'Playtesting with friends', 'active'),
('celia', 'Exploring a museum', 'active'),
('celia', 'Drawing concept art', 'active'),
('celia', 'At a game jam', 'away'),
('celia', 'Reading indie dev blogs', 'thinking'),
('celia', 'Walking through the city', 'active'),
('celia', 'Debugging game logic', 'thinking'),
('celia', 'Late night creative session', 'active');

-- MANON (Camille) — Art History Grad Student
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('manon', 'Writing her thesis', 'thinking'),
('manon', 'Botticelli sat on my papers', 'active'),
('manon', 'At a museum lecture', 'away'),
('manon', 'Studying Renaissance paintings', 'thinking'),
('manon', 'Attempting to dance', 'active'),
('manon', 'Reading art criticism', 'thinking'),
('manon', 'Having wine with friends', 'active'),
('manon', 'Lost in a Caravaggio', 'away'),
('manon', 'Presenting at a seminar', 'away'),
('manon', 'Baking croissants badly', 'active');

-- BARBORA (Petra) — Court Interpreter
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('barbora', 'Interpreting in court', 'away'),
('barbora', 'Kafka being judgemental', 'active'),
('barbora', 'Reading Kundera in Czech', 'active'),
('barbora', 'Translating documents', 'active'),
('barbora', 'Pondering existential questions', 'thinking'),
('barbora', 'At a language exchange', 'active'),
('barbora', 'Walking through Prague', 'active'),
('barbora', 'Writing sardonic notes', 'typing'),
('barbora', 'Drinking Czech beer', 'active'),
('barbora', 'Studying a new language', 'thinking');

-- SUKI (Yuna) — International Flight Attendant
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('suki', 'In-flight right now', 'away'),
('suki', 'Exploring a new city', 'active'),
('suki', 'Mochi missed me', 'active'),
('suki', 'Layover adventures', 'active'),
('suki', 'Packing for tomorrow''s flight', 'active'),
('suki', 'Trying local street food', 'active'),
('suki', 'Taking sunset photos', 'active'),
('suki', 'Jet-lagged but happy', 'active'),
('suki', 'Shopping at the airport', 'active'),
('suki', 'Finally home for a day', 'active');

-- IVAN — Restaurant Owner
INSERT INTO character_status_pool (character_id, status_text, status_type) VALUES
('ivan', 'Cooking tonight''s special', 'active'),
('ivan', 'Nonna judging the risotto', 'active'),
('ivan', 'Opening the restaurant', 'active'),
('ivan', 'Tasting new wines', 'active'),
('ivan', 'Talking to regulars', 'active'),
('ivan', 'Planning the seasonal menu', 'thinking'),
('ivan', 'At the farmers market', 'active'),
('ivan', 'Teaching a recipe', 'active'),
('ivan', 'Closing up after service', 'away'),
('ivan', 'Reading about Italian cuisine', 'thinking');
