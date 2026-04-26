-- ============================================================================
-- Seed: Interest Taxonomy — 16 categories + ~200 subcategories
-- ============================================================================

-- Categories
INSERT INTO interest_categories (id, name, emoji, color, display_order, translations) VALUES
('music', 'Music', '🎵', '#E74C8B', 1, '{"ru": {"name": "Музыка"}}'),
('film_tv', 'Film & TV', '🎬', '#F59E0B', 2, '{"ru": {"name": "Кино и ТВ"}}'),
('books', 'Books', '📚', '#8B5CF6', 3, '{"ru": {"name": "Книги"}}'),
('gaming', 'Gaming', '🎮', '#22C55E', 4, '{"ru": {"name": "Игры"}}'),
('art_design', 'Art & Design', '🎨', '#EC4899', 5, '{"ru": {"name": "Искусство"}}'),
('travel', 'Travel', '✈️', '#38BDF8', 6, '{"ru": {"name": "Путешествия"}}'),
('food_drink', 'Food & Drink', '🍜', '#FB923C', 7, '{"ru": {"name": "Еда и напитки"}}'),
('fitness', 'Fitness', '💪', '#EF4444', 8, '{"ru": {"name": "Фитнес"}}'),
('nature', 'Nature', '🌿', '#10B981', 9, '{"ru": {"name": "Природа"}}'),
('tech', 'Tech', '💻', '#6366F1', 10, '{"ru": {"name": "Технологии"}}'),
('sport', 'Sport', '⚽', '#14B8A6', 11, '{"ru": {"name": "Спорт"}}'),
('fashion', 'Fashion', '👗', '#D946EF', 12, '{"ru": {"name": "Мода"}}'),
('science', 'Science', '🔬', '#0EA5E9', 13, '{"ru": {"name": "Наука"}}'),
('photography', 'Photography', '📸', '#A855F7', 14, '{"ru": {"name": "Фотография"}}'),
('history', 'History', '🏛️', '#B45309', 15, '{"ru": {"name": "История"}}'),
('music_making', 'Music Making', '🎸', '#DC2626', 16, '{"ru": {"name": "Создание музыки"}}');

-- Subcategories: music
INSERT INTO interest_subcategories (id, category_id, name, display_order, is_primary, translations) VALUES
('music__indie_alt', 'music', 'Indie/Alt', 1, true, '{"ru": {"name": "Инди/Альтернатива"}}'),
('music__hiphop_rnb', 'music', 'Hip-hop/R&B', 2, true, '{"ru": {"name": "Хип-хоп/R&B"}}'),
('music__electronic_edm', 'music', 'Electronic/EDM', 3, true, '{"ru": {"name": "Электроника/EDM"}}'),
('music__classical', 'music', 'Classical', 4, true, '{"ru": {"name": "Классика"}}'),
('music__pop', 'music', 'Pop', 5, true, '{"ru": {"name": "Поп"}}'),
('music__rock', 'music', 'Rock', 6, true, '{"ru": {"name": "Рок"}}'),
('music__jazz', 'music', 'Jazz', 7, true, '{"ru": {"name": "Джаз"}}'),
('music__latin', 'music', 'Latin', 8, true, '{"ru": {"name": "Латинская музыка"}}'),
('music__metal', 'music', 'Metal', 9, false, '{"ru": {"name": "Метал"}}'),
('music__kpop', 'music', 'K-pop', 10, false, '{"ru": {"name": "K-pop"}}'),
('music__lofi', 'music', 'Lo-fi', 11, false, '{"ru": {"name": "Lo-fi"}}'),
('music__country', 'music', 'Country', 12, false, '{"ru": {"name": "Кантри"}}'),
('music__soul_funk', 'music', 'Soul/Funk', 13, false, '{"ru": {"name": "Соул/Фанк"}}'),
('music__punk', 'music', 'Punk', 14, false, '{"ru": {"name": "Панк"}}'),
('music__reggae', 'music', 'Reggae', 15, false, '{"ru": {"name": "Регги"}}');

-- Subcategories: film_tv
INSERT INTO interest_subcategories (id, category_id, name, display_order, is_primary, translations) VALUES
('film_tv__arthouse', 'film_tv', 'Arthouse', 1, true, '{"ru": {"name": "Арт-хаус"}}'),
('film_tv__horror', 'film_tv', 'Horror', 2, true, '{"ru": {"name": "Ужасы"}}'),
('film_tv__scifi', 'film_tv', 'Sci-fi', 3, true, '{"ru": {"name": "Фантастика"}}'),
('film_tv__romcoms', 'film_tv', 'Rom-coms', 4, true, '{"ru": {"name": "Ромкомы"}}'),
('film_tv__anime', 'film_tv', 'Anime', 5, true, '{"ru": {"name": "Аниме"}}'),
('film_tv__documentaries', 'film_tv', 'Documentaries', 6, true, '{"ru": {"name": "Документальное"}}'),
('film_tv__kdrama', 'film_tv', 'K-drama', 7, true, '{"ru": {"name": "Дорамы"}}'),
('film_tv__reality_tv', 'film_tv', 'Reality TV', 8, true, '{"ru": {"name": "Реалити-шоу"}}'),
('film_tv__thrillers', 'film_tv', 'Thrillers', 9, false, '{"ru": {"name": "Триллеры"}}'),
('film_tv__marvel_dc', 'film_tv', 'Marvel/DC', 10, false, '{"ru": {"name": "Marvel/DC"}}'),
('film_tv__fantasy', 'film_tv', 'Fantasy', 11, false, '{"ru": {"name": "Фэнтези"}}'),
('film_tv__classic_cinema', 'film_tv', 'Classic Cinema', 12, false, '{"ru": {"name": "Классическое кино"}}'),
('film_tv__sitcoms', 'film_tv', 'Sitcoms', 13, false, '{"ru": {"name": "Ситкомы"}}'),
('film_tv__true_crime', 'film_tv', 'True Crime', 14, false, '{"ru": {"name": "Тру-крайм"}}'),
('film_tv__bollywood', 'film_tv', 'Bollywood', 15, false, '{"ru": {"name": "Болливуд"}}');

-- Subcategories: books
INSERT INTO interest_subcategories (id, category_id, name, display_order, is_primary, translations) VALUES
('books__literary_fiction', 'books', 'Literary Fiction', 1, true, '{"ru": {"name": "Худ. литература"}}'),
('books__scifi_fantasy', 'books', 'Sci-fi/Fantasy', 2, true, '{"ru": {"name": "Фантастика"}}'),
('books__nonfiction', 'books', 'Non-fiction', 3, true, '{"ru": {"name": "Нон-фикшн"}}'),
('books__poetry', 'books', 'Poetry', 4, true, '{"ru": {"name": "Поэзия"}}'),
('books__manga', 'books', 'Manga', 5, true, '{"ru": {"name": "Манга"}}'),
('books__self_help', 'books', 'Self-help', 6, true, '{"ru": {"name": "Саморазвитие"}}'),
('books__thrillers', 'books', 'Thrillers', 7, true, '{"ru": {"name": "Триллеры"}}'),
('books__romance', 'books', 'Romance', 8, true, '{"ru": {"name": "Романтика"}}'),
('books__philosophy', 'books', 'Philosophy', 9, false, '{"ru": {"name": "Философия"}}'),
('books__history', 'books', 'History', 10, false, '{"ru": {"name": "История"}}'),
('books__horror', 'books', 'Horror', 11, false, '{"ru": {"name": "Ужасы"}}'),
('books__comics', 'books', 'Comics/Graphic Novels', 12, false, '{"ru": {"name": "Комиксы"}}'),
('books__biography', 'books', 'Biography', 13, false, '{"ru": {"name": "Биография"}}'),
('books__true_crime', 'books', 'True Crime', 14, false, '{"ru": {"name": "Тру-крайм"}}');

-- Subcategories: gaming
INSERT INTO interest_subcategories (id, category_id, name, display_order, is_primary, translations) VALUES
('gaming__rpgs', 'gaming', 'RPGs', 1, true, '{"ru": {"name": "RPG"}}'),
('gaming__competitive_fps', 'gaming', 'Competitive/FPS', 2, true, '{"ru": {"name": "Шутеры/FPS"}}'),
('gaming__cozy_indie', 'gaming', 'Cozy/Indie', 3, true, '{"ru": {"name": "Уютные/Инди"}}'),
('gaming__retro', 'gaming', 'Retro', 4, true, '{"ru": {"name": "Ретро"}}'),
('gaming__story_driven', 'gaming', 'Story-driven', 5, true, '{"ru": {"name": "Сюжетные"}}'),
('gaming__mobile', 'gaming', 'Mobile', 6, true, '{"ru": {"name": "Мобильные"}}'),
('gaming__vr', 'gaming', 'VR', 7, true, '{"ru": {"name": "VR"}}'),
('gaming__mmos', 'gaming', 'MMOs', 8, true, '{"ru": {"name": "MMO"}}'),
('gaming__roguelikes', 'gaming', 'Roguelikes', 9, false, '{"ru": {"name": "Рогалики"}}'),
('gaming__survival', 'gaming', 'Survival', 10, false, '{"ru": {"name": "Выживание"}}'),
('gaming__strategy', 'gaming', 'Strategy', 11, false, '{"ru": {"name": "Стратегии"}}'),
('gaming__fighting', 'gaming', 'Fighting', 12, false, '{"ru": {"name": "Файтинги"}}'),
('gaming__simulation', 'gaming', 'Simulation', 13, false, '{"ru": {"name": "Симуляторы"}}'),
('gaming__sandbox', 'gaming', 'Sandbox', 14, false, '{"ru": {"name": "Песочницы"}}'),
('gaming__horror', 'gaming', 'Horror', 15, false, '{"ru": {"name": "Хорроры"}}');

-- Subcategories: art_design
INSERT INTO interest_subcategories (id, category_id, name, display_order, is_primary, translations) VALUES
('art_design__street_art', 'art_design', 'Street Art', 1, true, '{"ru": {"name": "Стрит-арт"}}'),
('art_design__digital_art', 'art_design', 'Digital Art', 2, true, '{"ru": {"name": "Цифровое искусство"}}'),
('art_design__gallery_fine', 'art_design', 'Gallery/Fine Art', 3, true, '{"ru": {"name": "Галерея/Высокое"}}'),
('art_design__crafts_diy', 'art_design', 'Crafts/DIY', 4, true, '{"ru": {"name": "Рукоделие/DIY"}}'),
('art_design__animation', 'art_design', 'Animation', 5, true, '{"ru": {"name": "Анимация"}}'),
('art_design__architecture', 'art_design', 'Architecture', 6, true, '{"ru": {"name": "Архитектура"}}'),
('art_design__graphic_design', 'art_design', 'Graphic Design', 7, true, '{"ru": {"name": "Графический дизайн"}}'),
('art_design__typography', 'art_design', 'Typography', 8, true, '{"ru": {"name": "Типографика"}}'),
('art_design__sculpture', 'art_design', 'Sculpture', 9, false, '{"ru": {"name": "Скульптура"}}'),
('art_design__tattoo_art', 'art_design', 'Tattoo Art', 10, false, '{"ru": {"name": "Тату"}}'),
('art_design__collage', 'art_design', 'Collage', 11, false, '{"ru": {"name": "Коллаж"}}'),
('art_design__calligraphy', 'art_design', 'Calligraphy', 12, false, '{"ru": {"name": "Каллиграфия"}}');

-- Subcategories: travel
INSERT INTO interest_subcategories (id, category_id, name, display_order, is_primary, translations) VALUES
('travel__backpacking', 'travel', 'Backpacking', 1, true, '{"ru": {"name": "Бэкпекинг"}}'),
('travel__city_breaks', 'travel', 'City Breaks', 2, true, '{"ru": {"name": "Городские поездки"}}'),
('travel__roadtrips', 'travel', 'Roadtrips', 3, true, '{"ru": {"name": "Автопутешествия"}}'),
('travel__luxury', 'travel', 'Luxury', 4, true, '{"ru": {"name": "Люкс"}}'),
('travel__off_grid', 'travel', 'Off-grid', 5, true, '{"ru": {"name": "Вдали от цивилизации"}}'),
('travel__solo', 'travel', 'Solo Travel', 6, true, '{"ru": {"name": "Соло"}}'),
('travel__food_tourism', 'travel', 'Food Tourism', 7, true, '{"ru": {"name": "Гастротуризм"}}'),
('travel__beach', 'travel', 'Beach', 8, true, '{"ru": {"name": "Пляжный"}}'),
('travel__mountains', 'travel', 'Mountains', 9, false, '{"ru": {"name": "Горы"}}'),
('travel__cultural', 'travel', 'Cultural', 10, false, '{"ru": {"name": "Культурный"}}'),
('travel__volunteering', 'travel', 'Volunteering', 11, false, '{"ru": {"name": "Волонтёрство"}}'),
('travel__digital_nomad', 'travel', 'Digital Nomad', 12, false, '{"ru": {"name": "Цифровой кочевник"}}');

-- Subcategories: food_drink
INSERT INTO interest_subcategories (id, category_id, name, display_order, is_primary, translations) VALUES
('food_drink__cooking', 'food_drink', 'Cooking', 1, true, '{"ru": {"name": "Готовка"}}'),
('food_drink__street_food', 'food_drink', 'Street Food', 2, true, '{"ru": {"name": "Стрит-фуд"}}'),
('food_drink__fine_dining', 'food_drink', 'Fine Dining', 3, true, '{"ru": {"name": "Высокая кухня"}}'),
('food_drink__baking', 'food_drink', 'Baking', 4, true, '{"ru": {"name": "Выпечка"}}'),
('food_drink__coffee_tea', 'food_drink', 'Coffee/Tea', 5, true, '{"ru": {"name": "Кофе/Чай"}}'),
('food_drink__wine', 'food_drink', 'Wine', 6, true, '{"ru": {"name": "Вино"}}'),
('food_drink__vegan', 'food_drink', 'Vegan', 7, true, '{"ru": {"name": "Веган"}}'),
('food_drink__bbq', 'food_drink', 'BBQ', 8, true, '{"ru": {"name": "BBQ"}}'),
('food_drink__fermentation', 'food_drink', 'Fermentation', 9, false, '{"ru": {"name": "Ферментация"}}'),
('food_drink__cocktails', 'food_drink', 'Cocktails', 10, false, '{"ru": {"name": "Коктейли"}}'),
('food_drink__food_photography', 'food_drink', 'Food Photography', 11, false, '{"ru": {"name": "Фуд-фото"}}'),
('food_drink__comfort_food', 'food_drink', 'Comfort Food', 12, false, '{"ru": {"name": "Комфорт-фуд"}}'),
('food_drink__spicy', 'food_drink', 'Spicy Food', 13, false, '{"ru": {"name": "Острая еда"}}');

-- Subcategories: fitness
INSERT INTO interest_subcategories (id, category_id, name, display_order, is_primary, translations) VALUES
('fitness__gym_lifting', 'fitness', 'Gym/Lifting', 1, true, '{"ru": {"name": "Зал/Железо"}}'),
('fitness__yoga_pilates', 'fitness', 'Yoga/Pilates', 2, true, '{"ru": {"name": "Йога/Пилатес"}}'),
('fitness__running', 'fitness', 'Running', 3, true, '{"ru": {"name": "Бег"}}'),
('fitness__martial_arts', 'fitness', 'Martial Arts', 4, true, '{"ru": {"name": "Единоборства"}}'),
('fitness__dance', 'fitness', 'Dance', 5, true, '{"ru": {"name": "Танцы"}}'),
('fitness__swimming', 'fitness', 'Swimming', 6, true, '{"ru": {"name": "Плавание"}}'),
('fitness__crossfit', 'fitness', 'CrossFit', 7, true, '{"ru": {"name": "Кроссфит"}}'),
('fitness__climbing', 'fitness', 'Climbing', 8, true, '{"ru": {"name": "Скалолазание"}}'),
('fitness__cycling', 'fitness', 'Cycling', 9, false, '{"ru": {"name": "Велоспорт"}}'),
('fitness__calisthenics', 'fitness', 'Calisthenics', 10, false, '{"ru": {"name": "Калистеника"}}'),
('fitness__hiking', 'fitness', 'Hiking', 11, false, '{"ru": {"name": "Пеший туризм"}}'),
('fitness__boxing', 'fitness', 'Boxing', 12, false, '{"ru": {"name": "Бокс"}}'),
('fitness__stretching', 'fitness', 'Stretching', 13, false, '{"ru": {"name": "Растяжка"}}');

-- Subcategories: nature
INSERT INTO interest_subcategories (id, category_id, name, display_order, is_primary, translations) VALUES
('nature__hiking', 'nature', 'Hiking', 1, true, '{"ru": {"name": "Хайкинг"}}'),
('nature__gardening', 'nature', 'Gardening', 2, true, '{"ru": {"name": "Садоводство"}}'),
('nature__camping', 'nature', 'Camping', 3, true, '{"ru": {"name": "Кемпинг"}}'),
('nature__ocean_surf', 'nature', 'Ocean/Surf', 4, true, '{"ru": {"name": "Океан/Сёрфинг"}}'),
('nature__birdwatching', 'nature', 'Birdwatching', 5, true, '{"ru": {"name": "Наблюдение за птицами"}}'),
('nature__mountains', 'nature', 'Mountains', 6, true, '{"ru": {"name": "Горы"}}'),
('nature__stargazing', 'nature', 'Stargazing', 7, true, '{"ru": {"name": "Наблюдение за звёздами"}}'),
('nature__foraging', 'nature', 'Foraging', 8, true, '{"ru": {"name": "Собирательство"}}'),
('nature__wildlife', 'nature', 'Wildlife', 9, false, '{"ru": {"name": "Дикая природа"}}'),
('nature__rivers_lakes', 'nature', 'Rivers/Lakes', 10, false, '{"ru": {"name": "Реки/Озёра"}}'),
('nature__desert', 'nature', 'Desert', 11, false, '{"ru": {"name": "Пустыня"}}'),
('nature__storms', 'nature', 'Storms', 12, false, '{"ru": {"name": "Штормы"}}'),
('nature__conservation', 'nature', 'Conservation', 13, false, '{"ru": {"name": "Охрана природы"}}');

-- Subcategories: tech
INSERT INTO interest_subcategories (id, category_id, name, display_order, is_primary, translations) VALUES
('tech__ai_ml', 'tech', 'AI/ML', 1, true, '{"ru": {"name": "ИИ/ML"}}'),
('tech__startups', 'tech', 'Startups', 2, true, '{"ru": {"name": "Стартапы"}}'),
('tech__gadgets', 'tech', 'Gadgets', 3, true, '{"ru": {"name": "Гаджеты"}}'),
('tech__open_source', 'tech', 'Open Source', 4, true, '{"ru": {"name": "Open Source"}}'),
('tech__design_ux', 'tech', 'Design/UX', 5, true, '{"ru": {"name": "Дизайн/UX"}}'),
('tech__crypto', 'tech', 'Crypto', 6, true, '{"ru": {"name": "Крипто"}}'),
('tech__robotics', 'tech', 'Robotics', 7, true, '{"ru": {"name": "Робототехника"}}'),
('tech__cybersecurity', 'tech', 'Cybersecurity', 8, true, '{"ru": {"name": "Кибербезопасность"}}'),
('tech__3d_printing', 'tech', '3D Printing', 9, false, '{"ru": {"name": "3D-печать"}}'),
('tech__home_automation', 'tech', 'Home Automation', 10, false, '{"ru": {"name": "Умный дом"}}'),
('tech__space_tech', 'tech', 'Space Tech', 11, false, '{"ru": {"name": "Космические технологии"}}'),
('tech__game_dev', 'tech', 'Game Dev', 12, false, '{"ru": {"name": "Разработка игр"}}');

-- Subcategories: sport
INSERT INTO interest_subcategories (id, category_id, name, display_order, is_primary, translations) VALUES
('sport__football', 'sport', 'Football', 1, true, '{"ru": {"name": "Футбол"}}'),
('sport__basketball', 'sport', 'Basketball', 2, true, '{"ru": {"name": "Баскетбол"}}'),
('sport__f1_motorsport', 'sport', 'F1/Motorsport', 3, true, '{"ru": {"name": "F1/Автоспорт"}}'),
('sport__tennis', 'sport', 'Tennis', 4, true, '{"ru": {"name": "Теннис"}}'),
('sport__combat_sports', 'sport', 'Combat Sports', 5, true, '{"ru": {"name": "Единоборства"}}'),
('sport__extreme_sports', 'sport', 'Extreme Sports', 6, true, '{"ru": {"name": "Экстремальный спорт"}}'),
('sport__cricket', 'sport', 'Cricket', 7, true, '{"ru": {"name": "Крикет"}}'),
('sport__swimming', 'sport', 'Swimming', 8, true, '{"ru": {"name": "Плавание"}}'),
('sport__athletics', 'sport', 'Athletics', 9, false, '{"ru": {"name": "Лёгкая атлетика"}}'),
('sport__volleyball', 'sport', 'Volleyball', 10, false, '{"ru": {"name": "Волейбол"}}'),
('sport__golf', 'sport', 'Golf', 11, false, '{"ru": {"name": "Гольф"}}'),
('sport__winter_sports', 'sport', 'Winter Sports', 12, false, '{"ru": {"name": "Зимние виды"}}'),
('sport__esports', 'sport', 'Esports', 13, false, '{"ru": {"name": "Киберспорт"}}');

-- Subcategories: fashion
INSERT INTO interest_subcategories (id, category_id, name, display_order, is_primary, translations) VALUES
('fashion__streetwear', 'fashion', 'Streetwear', 1, true, '{"ru": {"name": "Стритвир"}}'),
('fashion__vintage', 'fashion', 'Vintage', 2, true, '{"ru": {"name": "Винтаж"}}'),
('fashion__minimalist', 'fashion', 'Minimalist', 3, true, '{"ru": {"name": "Минимализм"}}'),
('fashion__haute_couture', 'fashion', 'Haute Couture', 4, true, '{"ru": {"name": "Высокая мода"}}'),
('fashion__thrifting', 'fashion', 'Thrifting', 5, true, '{"ru": {"name": "Секонд-хенд"}}'),
('fashion__sneakers', 'fashion', 'Sneakers', 6, true, '{"ru": {"name": "Кроссовки"}}'),
('fashion__sustainable', 'fashion', 'Sustainable', 7, true, '{"ru": {"name": "Эко-мода"}}'),
('fashion__jewelry', 'fashion', 'Jewelry', 8, true, '{"ru": {"name": "Украшения"}}'),
('fashion__unisex', 'fashion', 'Unisex', 9, false, '{"ru": {"name": "Унисекс"}}'),
('fashion__y2k', 'fashion', 'Y2K', 10, false, '{"ru": {"name": "Y2K"}}'),
('fashion__gothic', 'fashion', 'Gothic', 11, false, '{"ru": {"name": "Готика"}}'),
('fashion__preppy', 'fashion', 'Preppy', 12, false, '{"ru": {"name": "Преппи"}}');

-- Subcategories: science
INSERT INTO interest_subcategories (id, category_id, name, display_order, is_primary, translations) VALUES
('science__space_astro', 'science', 'Space/Astro', 1, true, '{"ru": {"name": "Космос/Астрономия"}}'),
('science__biology', 'science', 'Biology', 2, true, '{"ru": {"name": "Биология"}}'),
('science__physics', 'science', 'Physics', 3, true, '{"ru": {"name": "Физика"}}'),
('science__psychology', 'science', 'Psychology', 4, true, '{"ru": {"name": "Психология"}}'),
('science__philosophy', 'science', 'Philosophy', 5, true, '{"ru": {"name": "Философия"}}'),
('science__neuroscience', 'science', 'Neuroscience', 6, true, '{"ru": {"name": "Нейронаука"}}'),
('science__chemistry', 'science', 'Chemistry', 7, true, '{"ru": {"name": "Химия"}}'),
('science__ecology', 'science', 'Ecology', 8, true, '{"ru": {"name": "Экология"}}'),
('science__genetics', 'science', 'Genetics', 9, false, '{"ru": {"name": "Генетика"}}'),
('science__quantum', 'science', 'Quantum', 10, false, '{"ru": {"name": "Квантовая физика"}}'),
('science__marine_bio', 'science', 'Marine Biology', 11, false, '{"ru": {"name": "Морская биология"}}'),
('science__climate', 'science', 'Climate', 12, false, '{"ru": {"name": "Климат"}}');

-- Subcategories: photography
INSERT INTO interest_subcategories (id, category_id, name, display_order, is_primary, translations) VALUES
('photography__film_analog', 'photography', 'Film/Analog', 1, true, '{"ru": {"name": "Плёночная"}}'),
('photography__portrait', 'photography', 'Portrait', 2, true, '{"ru": {"name": "Портретная"}}'),
('photography__street', 'photography', 'Street', 3, true, '{"ru": {"name": "Уличная"}}'),
('photography__landscape', 'photography', 'Landscape', 4, true, '{"ru": {"name": "Пейзажная"}}'),
('photography__experimental', 'photography', 'Experimental', 5, true, '{"ru": {"name": "Экспериментальная"}}'),
('photography__drone', 'photography', 'Drone', 6, true, '{"ru": {"name": "Дроновая"}}'),
('photography__astrophotography', 'photography', 'Astrophotography', 7, true, '{"ru": {"name": "Астрофотография"}}'),
('photography__wildlife', 'photography', 'Wildlife', 8, true, '{"ru": {"name": "Дикая природа"}}'),
('photography__architecture', 'photography', 'Architecture', 9, false, '{"ru": {"name": "Архитектурная"}}'),
('photography__macro', 'photography', 'Macro', 10, false, '{"ru": {"name": "Макро"}}'),
('photography__underwater', 'photography', 'Underwater', 11, false, '{"ru": {"name": "Подводная"}}'),
('photography__event', 'photography', 'Event', 12, false, '{"ru": {"name": "Событийная"}}');

-- Subcategories: history
INSERT INTO interest_subcategories (id, category_id, name, display_order, is_primary, translations) VALUES
('history__ancient', 'history', 'Ancient', 1, true, '{"ru": {"name": "Древний мир"}}'),
('history__wwii', 'history', 'WWII', 2, true, '{"ru": {"name": "Вторая мировая"}}'),
('history__cultural', 'history', 'Cultural', 3, true, '{"ru": {"name": "Культурная"}}'),
('history__alt_history', 'history', 'Alt-history', 4, true, '{"ru": {"name": "Альт-история"}}'),
('history__archaeology', 'history', 'Archaeology', 5, true, '{"ru": {"name": "Археология"}}'),
('history__mythology', 'history', 'Mythology', 6, true, '{"ru": {"name": "Мифология"}}'),
('history__medieval', 'history', 'Medieval', 7, true, '{"ru": {"name": "Средневековье"}}'),
('history__colonial', 'history', 'Colonial', 8, true, '{"ru": {"name": "Колониальная"}}'),
('history__cold_war', 'history', 'Cold War', 9, false, '{"ru": {"name": "Холодная война"}}'),
('history__art_history', 'history', 'Art History', 10, false, '{"ru": {"name": "История искусства"}}'),
('history__military', 'history', 'Military', 11, false, '{"ru": {"name": "Военная"}}'),
('history__revolutions', 'history', 'Revolutions', 12, false, '{"ru": {"name": "Революции"}}');

-- Subcategories: music_making
INSERT INTO interest_subcategories (id, category_id, name, display_order, is_primary, translations) VALUES
('music_making__guitar', 'music_making', 'Guitar', 1, true, '{"ru": {"name": "Гитара"}}'),
('music_making__piano', 'music_making', 'Piano', 2, true, '{"ru": {"name": "Пианино"}}'),
('music_making__production_dj', 'music_making', 'Production/DJ', 3, true, '{"ru": {"name": "Продакшн/DJ"}}'),
('music_making__singing', 'music_making', 'Singing', 4, true, '{"ru": {"name": "Вокал"}}'),
('music_making__drums', 'music_making', 'Drums', 5, true, '{"ru": {"name": "Ударные"}}'),
('music_making__songwriting', 'music_making', 'Songwriting', 6, true, '{"ru": {"name": "Авторская песня"}}'),
('music_making__bass', 'music_making', 'Bass', 7, true, '{"ru": {"name": "Бас"}}'),
('music_making__violin', 'music_making', 'Violin', 8, true, '{"ru": {"name": "Скрипка"}}'),
('music_making__electronic_production', 'music_making', 'Electronic Production', 9, false, '{"ru": {"name": "Электронный продакшн"}}'),
('music_making__beatboxing', 'music_making', 'Beatboxing', 10, false, '{"ru": {"name": "Битбокс"}}'),
('music_making__music_theory', 'music_making', 'Music Theory', 11, false, '{"ru": {"name": "Теория музыки"}}'),
('music_making__mixing_mastering', 'music_making', 'Mixing/Mastering', 12, false, '{"ru": {"name": "Сведение/Мастеринг"}}');
