// supabase/functions/_shared/outfit_pools.ts
// Random outfit + pose combos per photo subcategory + gender.
// Each entry is a complete "wearing X, doing Y" string — outfit AND pose together.
// 8-10 variants per subcategory to avoid pattern repetition.

type Gender = "female" | "male";

const COMBOS: Record<string, { female: string[]; male: string[] }> = {

  // ═══════════════════════════════════════════════════════════════════
  // SELFIE
  // ═══════════════════════════════════════════════════════════════════

  selfie_default: {
    female: [
      "wearing a fitted white tee and high-waisted jeans, leaning against a wall with arms crossed, warm half-smile",
      "wearing an oversized cream knit sweater, sitting cross-legged on a chair, chin resting on hand",
      "wearing a cropped leather jacket over a floral blouse, walking toward camera, hair blowing",
      "wearing a soft lilac cardigan over a tank top, standing by a window, natural light on face",
      "wearing a denim jacket over a striped crop top, caught mid-laugh, head tilted back",
      "wearing a fitted black turtleneck, leaning on a doorframe, one eyebrow slightly raised",
      "wearing a linen button-up tucked into wide-leg pants, adjusting sunglasses on head, easy confidence",
      "wearing a graphic tee knotted at waist, sitting on stairs, looking up at camera with a grin",
      "wearing an off-shoulder sweater, holding coffee, looking out the window, peaceful",
      "wearing a vintage band tee and mom jeans, mirror selfie, phone in hand, casual vibe",
    ],
    male: [
      "wearing a fitted black tee and dark jeans, leaning on a railing, relaxed smirk",
      "wearing an open flannel over a white henley, hands in pockets, walking on a sidewalk",
      "wearing a navy crew neck sweater, sitting on a couch, one arm stretched across the back",
      "wearing a bomber jacket over a graphic tee, standing on a corner, looking off to the side",
      "wearing a linen button-up with top buttons undone, leaning against a brick wall, genuine smile",
      "wearing a plain white tee and chinos, caught mid-laugh, hand rubbing the back of his neck",
      "wearing a dark hoodie, sitting on steps, elbows on knees, looking straight at camera",
      "wearing a fitted polo, arms crossed, confident stance, warm outdoor light",
      "wearing a denim jacket and black jeans, walking through a crowd, glancing back at camera",
      "wearing a knit sweater with rolled sleeves, holding a book, sitting by a window",
    ],
  },

  selfie_beach: {
    female: [
      "wearing a light sundress with straw hat, walking along the waterline, looking back over shoulder",
      "wearing a bikini top with a flowy sarong, lying on a towel propped on elbows, squinting at camera",
      "wearing cropped denim shorts and a breezy linen top, sitting on rocks, waves splashing behind",
      "wearing a one-piece swimsuit with an open beach coverup, standing ankle-deep in surf, laughing",
      "wearing a colorful wrap dress, barefoot on the sand, holding sandals in one hand, wind in hair",
      "wearing a crochet bikini top and high-waisted shorts, leaning on a beach umbrella pole, playful smile",
      "wearing a tied-front crop top and swim bottoms, kneeling on a surfboard on sand, brushing hair back",
      "wearing a strapless sundress, sitting on a driftwood log, toes in sand, golden hour glow",
      "wearing a bikini with a sheer sarong tied at hip, walking out of the water, hair slicked back",
      "wearing a linen romper, sitting on a beach blanket, picnic around her, relaxed vibe",
    ],
    male: [
      "wearing an open linen shirt and board shorts, standing at the water's edge, looking out at sea",
      "wearing a tank top and swim trunks, sitting on sand with arms resting on knees, relaxed",
      "wearing a light Hawaiian shirt unbuttoned with shorts, walking along the beach, barefoot",
      "wearing board shorts and a faded surf tee, leaning on a surfboard stuck in sand, grinning",
      "wearing a fitted rashguard and swim shorts, just out of the water, running a hand through wet hair",
      "wearing linen shorts only, shirtless, sitting on rocks, looking at the horizon, peaceful",
      "wearing a casual tank and boardies, throwing a frisbee, caught mid-motion, laughing",
      "wearing swim trunks and an unbuttoned cotton shirt, lying in a hammock, one leg hanging off",
      "wearing a faded vintage tee and shorts, sitting on a boat dock, feet dangling over water",
      "wearing board shorts, towel over one shoulder, walking up from the ocean, dripping, easy smile",
    ],
  },

  selfie_party: {
    female: [
      "wearing a sequin top and black leather pants, dancing with one hand up, neon lights behind",
      "wearing a little black dress, leaning on a bar counter, drink in hand, smoky eye makeup",
      "wearing a metallic halter top and high-waisted skirt, caught mid-laugh in a group, sparkly lights",
      "wearing a velvet crop top and tailored trousers, posing against a wall with string lights, bold lipstick",
      "wearing a sheer blouse over a bralette, hair styled up, raising a glass, crowded dance floor",
      "wearing a satin mini dress, sitting in a booth, phone in hand, soft club lighting",
      "wearing a lace bodysuit with a blazer, standing at a DJ booth, confident stance",
      "wearing a glittery tube top and jeans, arms around friends, colorful party background",
    ],
    male: [
      "wearing a dark silk shirt and slim trousers, leaning on a bar, drink in hand, dim warm lighting",
      "wearing a black turtleneck and blazer, standing by a window, city nightlife behind him",
      "wearing a patterned short-sleeve shirt and dark pants, mid-conversation, expressive hand gesture",
      "wearing a leather jacket over a fitted tee, sitting in a booth, one arm on the backrest",
      "wearing an unbuttoned dark shirt and chain necklace, dancing, caught in motion, neon glow",
      "wearing a fitted vest over a dark henley, standing at a rooftop party, skyline behind",
      "wearing a crisp white shirt with rolled sleeves, laughing, holding a cocktail, fairy lights",
      "wearing a casual blazer and dark jeans, leaning against a speaker, cool and relaxed",
    ],
  },

  selfie_gym: {
    female: [
      "wearing a sports bra and high-waisted leggings, mid-rep on a machine, focused expression",
      "wearing a fitted tank and running shorts, sitting on a bench, towel around neck, catching breath",
      "wearing a matching workout set in deep green, stretching against a mirror, earbuds in",
      "wearing a crop hoodie and bike shorts, flexing in a mirror selfie, slight grin",
      "wearing a racerback top and joggers, wiping sweat with forearm, post-workout glow",
      "wearing a compression top and leggings, standing with hands on hips, confident after workout",
      "wearing a fitted tank, hair in high ponytail, mid-plank, determination in eyes",
      "wearing a zip-up sports jacket half-open, sitting on gym floor, water bottle nearby, relaxed",
    ],
    male: [
      "wearing a compression tee and athletic shorts, mid-rep on a pull-up bar, focused",
      "wearing a sleeveless hoodie and joggers, sitting on a weight bench, catching breath, post-set",
      "wearing a fitted tank top and basketball shorts, flexing casually in mirror, slight grin",
      "wearing a dry-fit shirt and training pants, stretching, one arm across chest",
      "wearing a cutoff tee showing arms, deadlift stance, chalk on hands, intense look",
      "wearing athletic shorts and compression top, standing with arms crossed, pumped muscles, confident",
      "wearing a plain tank top, towel over shoulder, walking between machines, determined",
      "wearing a hoodie with sleeves pushed up, sitting on stairs outside gym, headphones on, cooling down",
    ],
  },

  selfie_rain: {
    female: [
      "wearing a trench coat with ankle boots, tilting face up to the rain, eyes closed, peaceful",
      "wearing a leather jacket and scarf, running under an awning, laughing, hair damp",
      "wearing an oversized raincoat over a cozy sweater, splashing in a puddle, childlike joy",
      "wearing a long cardigan, standing under an umbrella, watching rain fall on a quiet street",
      "wearing a fitted peacoat, wet hair framing face, standing on a bridge, moody cityscape",
      "wearing a hoodie pulled up, peeking out at the rain, sitting on a covered bench",
      "wearing a waterproof jacket and jeans, walking through rain, looking back at camera, grinning",
      "wearing a cable-knit sweater, sitting in a window seat watching the storm, cup of tea in hand",
    ],
    male: [
      "wearing a long coat over a hoodie, walking through rain, collar up, city reflections on wet ground",
      "wearing a waxed jacket and beanie, standing under a streetlight, rain visible in the light beam",
      "wearing a dark parka, hands in pockets, walking alone on a wet sidewalk, contemplative",
      "wearing a leather jacket, rain-slicked hair, leaning under a shop awning, lighting",
      "wearing a wool overcoat and scarf, walking briskly, umbrella in hand, puddles splashing",
      "wearing a flannel and jeans, standing in a doorway, watching the downpour, relaxed",
      "wearing a rain jacket half-zipped, jogging through a park in the rain, laughing",
      "wearing a dark sweater, sitting on covered steps, elbows on knees, rain streaming off the roof",
    ],
  },

  selfie_rooftop: {
    female: [
      "wearing a slip dress with a denim jacket, leaning on railing, city lights behind, wind in hair",
      "wearing a blazer over a crop top, sitting on the ledge, legs crossed, skyline view",
      "wearing high-waisted pants and a silk camisole, standing with arms spread, golden hour backdrop",
      "wearing an off-shoulder top, holding a drink, looking out over the city, contemplative",
      "wearing a fitted turtleneck and leather pants, one hand on railing, looking straight at camera",
      "wearing a flowy skirt and fitted top, caught mid-turn, hair swinging, sunset glow",
      "wearing a casual dress, sitting on a blanket on the rooftop, fairy lights around, relaxed evening",
      "wearing jeans and a bralette top, standing at the edge, silhouette against pink sky",
    ],
    male: [
      "wearing a bomber jacket and chinos, leaning on railing, city panorama behind, easy confidence",
      "wearing a fitted tee and leather jacket, sitting on a ventilation unit, legs stretched out",
      "wearing a button-up with rolled sleeves, drink in hand, standing at the edge, sunset behind",
      "wearing a dark crew neck and jeans, wind-swept hair, looking out over the rooftops, thoughtful",
      "wearing a denim jacket over a hoodie, sitting on the rooftop floor, knees up, relaxed",
      "wearing a light sweater, arms crossed on the railing, chin resting on arms, watching the city",
      "wearing a polo and shorts, standing with hands in pockets, rooftop garden behind, golden light",
      "wearing a casual blazer, leaning back on a chair, feet up on railing, city at dusk",
    ],
  },

  selfie_car: {
    female: [
      "wearing a casual tee and sunglasses, seatbelt on, golden window light, hand on steering wheel",
      "wearing an oversized denim jacket, leaning on the passenger door, looking over sunglasses",
      "wearing a tank top, arm resting on open window, wind blowing hair, golden hour drive",
      "wearing a fitted blazer, sitting in the back seat, looking out the window, city passing by",
      "wearing a hoodie, messy bun, feet up on dashboard, road trip vibes, coffee cup",
      "wearing sunglasses on head, looking in rearview mirror, applying lip gloss, parked car",
      "wearing a summer dress, leaning out of a convertible, laughing, open road behind",
      "wearing a vintage tee, one elbow out the window, country road, carefree",
    ],
    male: [
      "wearing a fitted polo and sunglasses, one hand on wheel, other arm on window, cruising",
      "wearing a casual button-up with window down, golden hour light, relaxed driving position",
      "wearing a plain tee and watch, sitting in parked car, door open, one foot out, checking phone",
      "wearing a leather jacket, gripping the steering wheel, focused on the road, dramatic light",
      "wearing a hoodie, reclined in seat, parked, looking at camera through rearview mirror",
      "wearing sunglasses and a cap, driving a truck, desert road stretching behind, adventure vibes",
      "wearing a henley, sitting in the passenger seat, window down, wind in hair, laughing",
      "wearing a denim jacket, leaning on the hood of a parked car, arms crossed, city behind",
    ],
  },

  selfie_sunset: {
    female: [
      "wearing a flowing maxi dress, standing on a cliff, warm light painting her silhouette",
      "wearing a linen blouse and wide-leg pants, walking on a path, golden backlight in hair",
      "wearing a cropped sweater and skirt, sitting on a wall, legs dangling, sun melting behind buildings",
      "wearing a sundress, arms outstretched, spinning slowly, sunset sky exploding with color",
      "wearing a tank top and jeans, sitting on a bench, watching the sun go down, peaceful profile",
      "wearing a silk scarf and light dress, hair blowing, catching the last rays, dreamy expression",
      "wearing a off-shoulder top, leaning on a fence, fields behind, golden amber everywhere",
      "wearing a casual tee, sitting on a rooftop, knees to chest, sun dipping below the horizon",
    ],
    male: [
      "wearing a light linen shirt unbuttoned, standing at a lookout point, warm sunset glow on face",
      "wearing a fitted tee and joggers, sitting on rocks, watching the sun set, golden light on skin",
      "wearing a casual henley with sleeves pushed up, walking along a path, sunset silhouette",
      "wearing a thin sweater, leaning on a wooden fence, looking at the horizon, contemplative",
      "wearing shorts and a tank, sitting on a dock, feet in water, sun sinking, peaceful",
      "wearing a button-up rolled to elbows, standing on a bridge, river below reflecting orange sky",
      "wearing a dark tee, sitting on the hood of a car, one knee up, sunset behind mountains",
      "wearing a polo, arms folded, standing on a beach, warm light catching his profile",
    ],
  },

  selfie_snow: {
    female: [
      "wearing a puffy winter coat and knit beanie, catching snowflakes on tongue, rosy cheeks",
      "wearing a cozy turtleneck sweater and scarf, standing in falling snow, soft smile",
      "wearing a long wool coat with fur-lined hood, breath visible in cold air, snow in hair",
      "wearing a bright red parka, making a snow angel, laughing, seen from above",
      "wearing a thick knit sweater, holding a hot drink, standing in a snowy forest, peaceful",
      "wearing a winter hat with pom-pom, scarf over nose, only eyes visible, snow all around",
      "wearing a ski jacket, goggles pushed up on head, mountain behind, exhilarated grin",
      "wearing a faux fur coat, walking through a snowy street, footprints behind, fairy lights on trees",
    ],
    male: [
      "wearing a heavy parka and beanie, building a snowman, goofy grin, cheeks red from cold",
      "wearing a thick knit sweater and scarf, standing in a snowy field, cold breath visible, peaceful",
      "wearing a winter jacket and gloves, throwing a snowball at camera, mid-throw, laughing",
      "wearing a wool peacoat, walking through snow-covered streets, hands in pockets, city lights",
      "wearing a fleece pullover, sitting by a window, snow falling outside, hot cocoa in hand",
      "wearing a puffer vest over a flannel, chopping wood in snow, rugged and warm",
      "wearing a ski jacket, standing at the top of a slope, mountains behind, goggles on forehead",
      "wearing a chunky cable-knit, leaning against a cabin wall, snow on the roof, warm yellow light inside",
    ],
  },

  selfie_coffee: {
    female: [
      "wearing an oversized knit sweater, both hands wrapped around a mug, looking out a rain-streaked window",
      "wearing a turtleneck and jeans, chin resting on hand, elbow on cafe table, warm smile",
      "wearing a cardigan over a graphic tee, mid-sip, eyes peeking over the cup, cozy corner booth",
      "wearing a beret and scarf, sitting at an outdoor cafe, pastry on plate, people-watching",
      "wearing a striped long-sleeve, reading a book in a cafe, coffee going cold, lost in the story",
      "wearing a soft hoodie, sitting cross-legged in an armchair, laptop open, latte art untouched",
      "wearing a linen blouse, standing at a cafe counter, ordering, barista in the background",
      "wearing glasses and a cozy sweater, journaling in a cafe, pen in hand, coffee beside",
    ],
    male: [
      "wearing a henley and dark jeans, coffee cup in hand, standing by a cafe window, morning light",
      "wearing a cable knit sweater, sitting at a wooden table, both hands on mug, warm cafe light",
      "wearing a flannel shirt with rolled sleeves, reading a newspaper, espresso on the table, relaxed",
      "wearing a casual blazer, sitting outside a cafe, sunglasses on table, people-watching",
      "wearing a plain tee and watch, working on laptop in a coffee shop, focused but approachable",
      "wearing a dark sweater, standing at a pour-over bar, watching the barista work, fascinated",
      "wearing a vest over a button-up, sitting in a leather cafe chair, book in one hand, coffee in other",
      "wearing a hoodie, earbuds in, sitting in a window seat, rain outside, coffee steam rising",
    ],
  },

  selfie_concert: {
    female: [
      "wearing a band tee tied at waist and leather jacket, arms up in the crowd, stage lights behind",
      "wearing a crop top and high-waisted jeans, neon wristbands, singing along, eyes closed",
      "wearing a mesh top over a bralette, covered in festival glitter, dancing in a crowd",
      "wearing a denim vest with pins, front row, reaching toward the stage, pure joy on face",
      "wearing a flowing skirt and boots, swaying to music, fairy lights in the background",
      "wearing a vintage tee and shorts, sitting on someone's shoulders in the crowd, arms up",
      "wearing a sequin jacket, standing side-stage, watching the performer, awestruck profile",
      "wearing a crochet top, flower crown, festival field behind, golden hour, euphoric",
    ],
    male: [
      "wearing a vintage band tee and jeans, nodding to the beat, crowd behind, stage glow",
      "wearing a denim vest over a dark tee, arms crossed, watching the stage, focused and happy",
      "wearing a casual button-up with sleeves rolled, holding a drink, singing along, festival lights",
      "wearing a black tee, pushing through the crowd, determined to get closer, excitement on face",
      "wearing a flannel tied around waist, plain tee, jumping with the crowd, fist raised",
      "wearing a leather jacket, standing at the back of the venue, watching with a knowing smile",
      "wearing a tank top, covered in sweat, front row energy, stage lights hitting his face",
      "wearing a hoodie with sleeves pushed up, sitting on the grass at an outdoor festival, chill",
    ],
  },

  selfie_morning: {
    female: [
      "wearing an oversized sleep shirt, stretching in bed, one eye barely open, soft morning light",
      "wearing a silk robe loosely tied, standing by kitchen counter, coffee mug in hand, sleepy smile",
      "wearing a cozy oversized hoodie, hair in messy bun, lying in pillows, phone held above face",
      "wearing a tank top, sitting up in bed, blanket around shoulders, yawning, window light",
      "wearing pj shorts and a cropped tee, standing by open window, breathing in morning air",
      "wearing a long sleep tee, walking to kitchen, bare feet on hardwood, hair everywhere",
      "wearing a fuzzy robe, curled up on a couch, cat nearby, first sip of coffee, peaceful",
      "wearing a band tee slept in, sitting on the edge of the bed, rubbing eyes, sunlight streaming",
    ],
    male: [
      "wearing grey sweatpants, shirtless, standing by a window, morning light on chest, stretching",
      "wearing an old soft band tee, messy bed hair, pouring coffee in kitchen, half-awake grin",
      "wearing a white tank top, lying in bed, one arm behind head, looking at ceiling, peaceful",
      "wearing boxers and a robe, standing on a balcony, coffee in hand, watching the sunrise",
      "wearing joggers, shirtless, doing push-ups on bedroom floor, morning routine",
      "wearing a wrinkled henley, sitting at kitchen table, cereal bowl, scrolling phone, sleepy",
      "wearing a hoodie with hood up, shuffling to the bathroom, half-asleep, funny",
      "wearing sweatpants, standing at the stove, making eggs, morning sunlight, focused",
    ],
  },

  selfie_night: {
    female: [
      "wearing a black mini dress and heels, walking on a neon-lit street, looking back at camera",
      "wearing a satin top and dark jeans, leaning on a bar, smoky eye makeup, dim amber lighting",
      "wearing a sparkly crop top and leather pants, dancing in a club, caught mid-spin, lights streaking",
      "wearing a fitted blazer as a dress, standing under a streetlight, city at night behind her",
      "wearing a mesh top and high-waisted pants, sitting on a rooftop at night, city glowing below",
      "wearing a velvet dress, stepping out of a taxi, one heel on the curb, street reflections",
      "wearing a statement earrings and dark outfit, selfie in a restaurant bathroom mirror, moody lighting",
      "wearing a leather jacket over a slip dress, walking through a night market, colorful lights",
    ],
    male: [
      "wearing a dark fitted shirt with top button undone, walking on a city street, neon reflections",
      "wearing a black turtleneck and blazer, sitting at a dimly lit bar, drink in hand, pensive",
      "wearing a silk shirt and dark pants, dancing, caught in motion under club lights",
      "wearing a leather jacket, standing under a flickering sign, hands in pockets, moody",
      "wearing all dark clothes, walking across a bridge at night, city lights reflected in water",
      "wearing a fitted dark polo, sitting on a bench in a lit park, headphones around neck, late night",
      "wearing a casual suit without tie, leaving a restaurant, holding the door, confident stride",
      "wearing a dark hoodie, sitting on a fire escape at night, city sprawling below, contemplative",
    ],
  },

  selfie_park: {
    female: [
      "wearing a sundress and white sneakers, sitting on grass, legs stretched out, reading",
      "wearing jeans and a light blouse, walking on a tree-lined path, dappled sunlight on face",
      "wearing athletic wear, mid-jog on a park trail, earbuds in, focused and energized",
      "wearing a maxi skirt and tank top, lying under a tree, looking up through leaves",
      "wearing a denim jacket and shorts, sitting on a park bench, feeding pigeons, amused",
      "wearing a floral romper, standing by a pond, ducks nearby, serene expression",
      "wearing a crop top and bike shorts, doing yoga on the grass, peaceful concentration",
      "wearing a straw hat and summer dress, having a picnic, wine and cheese laid out, happy",
    ],
    male: [
      "wearing a casual polo and chinos, sitting on a bench, arm stretched across the back, relaxed",
      "wearing a light jacket and jeans, walking a dog on a park path, laughing at the dog",
      "wearing a fitted tee and shorts, lying on the grass, book on his chest, napping in the sun",
      "wearing running gear, stopped at a water fountain, catching breath, park trail behind",
      "wearing a flannel and jeans, sitting under a large tree, sketching in a notebook",
      "wearing a simple tee, playing guitar on a park bench, golden afternoon light",
      "wearing a cap and athletic shorts, playing frisbee, mid-catch, jumping, big grin",
      "wearing a sweater and chinos, sitting on steps by a pond, watching the water, thoughtful",
    ],
  },

  selfie_museum: {
    female: [
      "wearing a chic blazer and turtleneck, standing before a large painting, contemplative profile",
      "wearing a midi skirt and silk blouse, walking through a gallery, soft overhead lighting",
      "wearing all black with statement earrings, sitting on a gallery bench, studying a sculpture",
      "wearing a belted dress, leaning close to examine a painting detail, fascinated expression",
      "wearing wide-leg pants and a fitted top, standing in a grand museum hall, architecture above",
      "wearing a structured jacket, taking a photo of art with her phone, museum visitor vibe",
      "wearing a sleek outfit, reflected in a glass exhibit case, double exposure effect",
      "wearing a beret and scarf, sitting on museum steps outside, tired but happy, gallery bag",
    ],
    male: [
      "wearing a smart blazer and dark shirt, standing before paintings, hands behind back, thoughtful",
      "wearing a turtleneck and trousers, walking through a sculpture gallery, soft directional light",
      "wearing a button-up and slacks, sitting on a gallery bench, looking up at a large canvas",
      "wearing glasses and a casual jacket, leaning close to read a plaque, genuinely curious",
      "wearing a fitted sweater, standing in a modern art wing, abstract art behind, amused expression",
      "wearing a dark coat, standing in a museum rotunda, looking up at the ceiling, awestruck",
      "wearing smart casual, taking a photo of a sculpture with his phone, one hand in pocket",
      "wearing a scarf and peacoat, on the museum steps outside, golden afternoon, satisfied smile",
    ],
  },

  selfie_cooking: {
    female: [
      "wearing an apron over a casual tee, stirring a pot, steam rising, tasting from a wooden spoon",
      "wearing a messy oversized shirt, flour on cheek, rolling dough, kitchen counter chaos, laughing",
      "wearing a fitted tank and an apron, chopping vegetables, focused, colorful ingredients spread out",
      "wearing a cozy sweater with sleeves pushed up, decorating a cake, tongue out in concentration",
    ],
    male: [
      "wearing a plain tee and apron, flipping something in a pan, caught mid-toss, confident grin",
      "wearing a henley with sleeves rolled up, kneading dough, flour on forearms, focused",
      "wearing a casual button-up, tasting sauce from a spoon, one hand on hip, kitchen behind",
      "wearing a tank top and apron, grilling outside, tongs in hand, smoke rising, relaxed",
    ],
  },

  selfie_reading: {
    female: [
      "wearing a cozy oversized sweater, curled up in an armchair, book in lap, reading glasses on",
      "wearing a soft robe, lying in bed with a book, warm lamp light, completely absorbed",
      "wearing a turtleneck, sitting in a library, surrounded by books, one open in hands",
      "wearing a flannel and leggings, sitting on a window seat, book pressed to chest, looking outside",
    ],
    male: [
      "wearing a knit sweater, sitting in a leather chair, book in hand, warm study lighting",
      "wearing a casual shirt, lying on a couch, book held above face, legs hanging off the armrest",
      "wearing a hoodie, sitting at a desk, stack of books, one open, pen behind ear, studying",
      "wearing glasses and a cardigan, in a bookstore, browsing shelves, pulling out a title",
    ],
  },

  selfie_market: {
    female: [
      "wearing a sundress, holding a bouquet of fresh flowers, farmers market stalls behind, golden light",
      "wearing a straw bag on shoulder, picking fruit at a stand, examining it closely, vibrant colors",
      "wearing a linen top and shorts, walking through a market, tasting a sample, surprised delight",
      "wearing a floral blouse, carrying a paper bag of bread, chatting with a vendor, natural",
    ],
    male: [
      "wearing a casual tee, browsing a fruit stand, picking up something exotic, curious expression",
      "wearing a polo, carrying bags of groceries through a market, navigating the crowd, focused",
      "wearing a linen shirt, chatting with a food vendor, pointing at something, easy conversation",
      "wearing a cap and tank, eating street food at a market stall, sauce on fingers, happy mess",
    ],
  },

  selfie_pet: {
    female: [
      "sitting on a couch with pet on lap, wearing a soft sweater, both looking at camera, warm light",
      "lying on the floor face-to-face with pet, wearing a casual tee, laughing, pet licking face",
      "standing in a park, pet on leash, wearing athletic clothes, both mid-walk, happy energy",
      "sitting in bed, pet curled up beside, wearing pjs, reading, cozy morning scene",
    ],
    male: [
      "sitting on steps, pet beside him, wearing a casual jacket, one arm around the pet, proud",
      "lying on the grass, pet lying on his chest, wearing a tee, both eyes closed, peaceful",
      "walking on a trail, pet running ahead, wearing hiking gear, laughing at the pet's energy",
      "sitting on a couch, pet on his lap, wearing a hoodie, watching TV, lazy afternoon",
    ],
  },

  // ═══════════════════════════════════════════════════════════════════
  // OUTFIT (full body focus)
  // ═══════════════════════════════════════════════════════════════════

  outfit_default: {
    female: [
      "wearing a tailored blazer over a fitted dress, standing in a doorway, one hand on the frame, full body visible",
      "wearing high-waisted wide-leg pants and a tucked-in silk blouse, walking toward camera, confident stride",
      "wearing a denim jumpsuit with clean sneakers, leaning on a wall, full body mirror energy",
      "wearing a trench coat open over a simple outfit, standing on a sidewalk, city behind, elegant",
      "wearing a matching co-ord set, hands in pockets, turning slightly, showing the full outfit",
      "wearing a midi skirt and cropped cardigan, standing at a cafe entrance, holding the door",
      "wearing a leather skirt and oversized sweater, posing in a hallway, natural light from a window",
      "wearing fitted jeans and a statement jacket, standing on stairs, looking down at camera",
    ],
    male: [
      "wearing a fitted suit jacket and slim chinos, walking on a city street, clean shoes, full body",
      "wearing a crew neck sweater and tailored pants, standing with hands in pockets, minimal backdrop",
      "wearing a casual blazer over a plain tee and jeans, leaning on a post, relaxed but sharp",
      "wearing a bomber jacket and joggers, walking through a park, easy stride, sneakers visible",
      "wearing a button-up tucked into belted trousers, standing in front of a shop, arms at sides",
      "wearing a leather jacket and boots, standing on a corner, waiting to cross, full body visible",
      "wearing a polo and chinos, sitting on a wall, legs visible, loafers, casual elegance",
      "wearing a vest over a long-sleeve, dark pants, standing in a courtyard, architectural background",
    ],
  },

  outfit_dress: {
    female: [
      "wearing a flowing midi dress in rich emerald green, heels clicking on cobblestone, twirling slightly",
      "wearing a fitted black cocktail dress with statement necklace, standing in a dim hallway, elegant",
      "wearing a satin slip dress in champagne, delicate straps, holding a clutch, stepping out of a door",
      "wearing a floral wrap dress, cinched waist, wedge sandals, standing in a garden, sunlight",
      "wearing a red bodycon dress, standing on a staircase, one hand on the banister, powerful",
      "wearing a flowing white summer dress, running through a field, barefoot, fabric flying",
      "wearing a structured shirt dress in navy, belt at waist, standing at a desk, professional chic",
      "wearing a knit sweater dress with tall boots, walking down an autumn street, leaves falling",
    ],
    male: [
      "wearing a sharp tailored suit with pocket square, adjusting jacket button, full body, confident",
      "wearing a fitted vest over a crisp white shirt with rolled sleeves, standing at a reception",
      "wearing a three-piece suit in charcoal, walking down a corridor, briefcase in hand, sharp",
      "wearing a tuxedo, standing by a window, bow tie slightly loosened, end-of-night energy",
    ],
  },

  outfit_sporty: {
    female: [
      "wearing a matching workout set in deep navy with white sneakers, stretching on a track",
      "wearing a track jacket and leggings, jogging on a city sidewalk, ponytail bouncing",
      "wearing bike shorts and a fitted crop tee, standing with hands on hips, post-run glow",
      "wearing a tennis skirt and fitted top, holding a racket, walking onto a court",
      "wearing a sports bra and high-waisted running tights, mid-stride on a trail, mountains behind",
      "wearing a zip-up hoodie and shorts, sitting on bleachers, water bottle in hand, cooling down",
      "wearing a swim suit and track pants, standing by a pool, goggles on forehead, ready",
      "wearing leggings and a cropped puffer vest, walking out of a gym, bag over shoulder, energized",
    ],
    male: [
      "wearing athletic shorts and a compression top, sprinting on a field, mid-stride, powerful",
      "wearing a full tracksuit, fresh kicks, walking out of a gym, bag over shoulder, post-workout",
      "wearing basketball shorts and a fitted tank, dribbling on an outdoor court, focused",
      "wearing a running kit, crossing a finish line, arms raised, exhausted but triumphant",
      "wearing a cycling jersey and shorts, leaning on a bike, helmet under arm, scenic road behind",
      "wearing a hoodie and joggers, boxing stance, wraps on hands, gym bag nearby",
      "wearing a sleeveless tee and shorts, doing pull-ups on outdoor bars, park setting",
      "wearing a fitted polo and tennis shorts, walking off a court, racket bag on shoulder",
    ],
  },

  outfit_evening: {
    female: [
      "wearing a velvet blazer over a silk camisole with stilettos, standing at a restaurant entrance",
      "wearing a floor-length slit dress in deep burgundy, walking up stone steps, gown trailing",
      "wearing a fitted jumpsuit in black with bold gold jewelry, standing in a hotel lobby, full body",
      "wearing a beaded cocktail dress, sitting at a piano bar, legs crossed, heels visible",
      "wearing a structured gown with one shoulder, standing on a balcony, city night behind",
      "wearing a satin two-piece set, walking through a gallery opening, champagne in hand",
      "wearing a lace midi dress and pointed heels, stepping out of an elevator, confident",
      "wearing a sequin top tucked into a long skirt, standing under chandeliers, sparkling",
    ],
    male: [
      "wearing a tailored navy suit with white shirt, no tie, walking into a restaurant, confident",
      "wearing a silk shirt and dress pants, polished shoes, standing at a cocktail bar, one arm resting",
      "wearing all black — turtleneck, blazer, slim pants — standing in a dimly lit venue, sharp",
      "wearing a three-piece suit, sitting in a leather chair, glass of whiskey, dark wood surroundings",
      "wearing a dark blazer and open-collar shirt, leaving a theater, night crowd behind",
      "wearing a fitted vest and dress shirt, rolling sleeves, standing at an event, relaxed elegance",
      "wearing a dinner jacket, standing on a terrace, city night view, untied bow tie, end of night",
      "wearing a cashmere sweater and tailored pants, sitting at a candlelit table, intimate dinner",
    ],
  },

  outfit_home: {
    female: [
      "wearing an oversized hoodie and fuzzy socks, curled up on a couch, blanket, warm lamp light",
      "wearing matching pajama set, standing in kitchen making tea, morning routine, messy hair",
      "wearing a big knit cardigan over a tank and lounge pants, reading in a window seat",
      "wearing a sleep shirt and slippers, lying on the floor with legs up on the couch, scrolling phone",
      "wearing a cropped sweatshirt and joggers, doing a face mask, sitting cross-legged on bed",
      "wearing a robe, hair in a towel, standing in the bathroom, skincare bottles lined up",
      "wearing an oversized boyfriend shirt, cooking breakfast, dancing to music, barefoot",
      "wearing fuzzy pajama pants and a tank, building a blanket fort, fairy lights inside",
    ],
    male: [
      "wearing an old college sweater and sweatpants, lying on couch, remote in hand, lazy sunday",
      "wearing plaid lounge pants and a soft henley, standing in kitchen, making coffee, morning",
      "wearing a grey hoodie, sitting at a desk, gaming setup glowing, headphones on, focused",
      "wearing basketball shorts and an old tee, doing dishes, earbuds in, singing along",
      "wearing joggers and nothing else, standing at the fridge door, midnight snack, sleepy",
      "wearing a robe, sitting on the balcony with coffee, morning paper, city waking up below",
      "wearing a flannel and boxers, lying in bed, laptop on chest, watching something, cozy",
      "wearing a tank and shorts, doing push-ups in the living room, morning workout, determined",
    ],
  },

  outfit_street: {
    female: [
      "wearing cargo pants and a crop hoodie, chunky platform sneakers, walking downtown, confident",
      "wearing an oversized graphic tee and bike shorts, fresh Jordans, leaning on a graffiti wall",
      "wearing a bomber jacket, baggy jeans, and platform boots, standing at a crosswalk, city energy",
      "wearing a mesh layer over a sports bra, wide-leg pants, standing outside a record store",
      "wearing an oversized denim jacket covered in pins, mini skirt, doc martens, skateboard in hand",
      "wearing a puffer vest over a long-sleeve crop top, low-rise cargos, bucket hat, urban backdrop",
      "wearing a tracksuit with racing stripes, hoop earrings, standing by a subway entrance, posed",
      "wearing a leather jacket, plaid pants, boots, walking through a market, shopping bag in hand",
    ],
    male: [
      "wearing baggy jeans and a graphic tee, fresh Jordans, walking through an alley, graffiti walls",
      "wearing a streetwear hoodie, cargo pants, and Dunks, standing at a skate park, board under foot",
      "wearing an oversized flannel, black pants, and Vans, leaning on a fence, headphones around neck",
      "wearing a track jacket and joggers, standing outside a bodega, can of soda in hand, relaxed",
      "wearing a puffer jacket, beanie, and boots, walking through snow-dusted streets, hands in pockets",
      "wearing a vintage sports jersey over a long-sleeve, jeans, posted up on a stoop, neighborhood vibe",
      "wearing a tech fleece set, walking out of a corner store, confidence, city block behind",
      "wearing a denim jacket with patches, cuffed pants, boots, skateboard under arm, heading somewhere",
    ],
  },

  outfit_pajamas: {
    female: [
      "wearing a cute matching pj set with a hair scrunchie, sitting in bed, pillows everywhere",
      "wearing an oversized sleep tee that falls off one shoulder, fuzzy slippers, standing in hallway",
      "wearing a silk pajama set in soft pink, lying on stomach on bed, kicking feet, reading phone",
      "wearing flannel pajama pants and a crop top, dancing in the kitchen, making midnight snack",
      "wearing a onesie with animal ears on the hood, curled up on the couch, ridiculous and cozy",
      "wearing a long nightgown, standing by a window, moonlight, ethereal and sleepy",
      "wearing mismatched pj top and bottom, sitting on kitchen counter, eating cereal, 2am vibes",
      "wearing a satin sleep set, lying in bed, eye mask pushed up on forehead, just woke up",
    ],
    male: [
      "wearing plaid pajama pants and a plain white tee, standing in kitchen, pouring cereal, 2am",
      "wearing soft joggers and a faded old hoodie, bedhead, lying on couch, remote lost in cushions",
      "wearing boxers and a bathrobe, standing on the balcony, coffee, watching the sunrise",
      "wearing a full matching pajama set, looking surprisingly put together for bed, reading",
      "wearing sweatpants and no shirt, lying in bed, arm under pillow, half-asleep, warm light",
      "wearing an old band tee and boxers, gaming at 3am, screen glow on face, headphones on",
      "wearing flannel pants and a hoodie, making hot chocolate in kitchen, cozy winter night",
      "wearing a sleep shirt two sizes too big, shuffling to bathroom, eyes barely open, morning",
    ],
  },

  outfit_winter: {
    female: [
      "wearing a long wool coat, scarf and gloves, walking on a snowy street, breath visible, elegant",
      "wearing a puffy jacket with knit beanie and tall boots, standing in falling snow, catching flakes",
      "wearing a faux fur coat over a turtleneck, walking through a Christmas market, lights everywhere",
      "wearing a belted trench over layers, holding a to-go coffee, waiting at a bus stop, cold but chic",
      "wearing a cable-knit sweater dress and knee-high boots, standing by a fireplace, cozy cabin",
      "wearing a red peacoat with black gloves, walking in a park, bare trees, moody winter sky",
      "wearing a down jacket and earmuffs, ice skating, one arm out for balance, laughing",
      "wearing a thick scarf and leather jacket, standing at a harbor, cold wind, stoic and stylish",
    ],
    male: [
      "wearing a heavy peacoat and scarf, leather boots, walking through a snowy city square",
      "wearing a down jacket and beanie, hands in pockets, standing on a bridge, frozen river below",
      "wearing a wool overcoat over a thick sweater, walking through a winter market, warm drink",
      "wearing a shearling jacket and jeans, chopping wood outside a cabin, snow everywhere, rugged",
      "wearing a quilted vest over a flannel, standing by a truck, mountains in background, cold morning",
      "wearing a long dark coat, walking alone on a snowy path, streetlights, cinematic mood",
      "wearing a turtleneck and blazer, standing by a fireplace, glass of wine, indoor winter evening",
      "wearing a puffer and cargo pants, shoveling snow, red cheeks, breath clouds, working hard",
    ],
  },

  outfit_summer: {
    female: [
      "wearing a light sundress and espadrilles with a sun hat, walking on a cobblestone street, ice cream",
      "wearing linen shorts and a breezy crop top with sandals, sitting at an outdoor cafe, summer afternoon",
      "wearing a flowy maxi skirt and fitted tank top, walking through a sunflower field, golden light",
      "wearing a romper and straw bag, browsing an open-air market, colorful stalls, summer energy",
      "wearing a bikini top and high-waisted shorts, riding a bicycle, coastal road, wind in hair",
      "wearing a tiered mini dress, standing on a patio, cocktail in hand, sunset party vibes",
      "wearing white linen pants and a sleeveless top, walking on the beach at sunset, barefoot, serene",
      "wearing a crop tank and floral midi skirt, sitting on a fountain edge, splashing feet, playful",
    ],
    male: [
      "wearing a light polo and chino shorts with boat shoes, walking on a marina, sailboats behind",
      "wearing a linen shirt and shorts, sandals, sitting at a beachside bar, cold beer, relaxed",
      "wearing a fitted tee and light pants with sunglasses on head, riding a scooter, European town",
      "wearing a camp collar shirt and shorts, walking through a street market, trying food samples",
      "wearing swim trunks and an open button-up, standing on a dock, lake behind, summer camp vibes",
      "wearing a tank top and jogger shorts, playing volleyball on a beach, mid-spike, athletic",
      "wearing a guayabera shirt and linen pants, standing at a sunset viewpoint, tropical trees",
      "wearing a casual tee and board shorts, fishing from a pier, line in the water, patient and content",
    ],
  },

  // ═══════════════════════════════════════════════════════════════════
  // SPICY
  // ═══════════════════════════════════════════════════════════════════

  spicy_beach: {
    female: [
      "wearing a tiny string bikini, lying on stomach on sand, looking back over shoulder, sun-kissed skin",
      "wearing a barely-there bikini, walking out of the ocean, water dripping, hair slicked back, confident",
      "wearing a micro bikini and sunglasses, reclining on a beach lounger, one knee up, sultry look",
      "wearing a thong bikini, standing at the water's edge, hip cocked, waves hitting ankles, golden light",
      "wearing a sheer beach coverup open over a bikini, wind blowing it back, walking on sand, effortless",
      "wearing a wet one-piece with high cut, just emerged from the water, wringing out hair, radiant",
      "wearing a bikini, lying on a surfboard in shallow water, head propped on hand, playful",
      "wearing a triangle bikini top and sarong at her hips, sitting on rocks, ocean spray, wild beauty",
    ],
    male: [
      "wearing board shorts only, shirtless, walking out of the surf, water running off torso, athletic build",
      "wearing brief swim trunks, sitting on a rock, one knee up, looking out at the ocean, muscular back",
      "wearing low-rise swim shorts, lying on a towel, hands behind head, abs visible, relaxed in sun",
      "wearing just swim trunks, standing at water's edge, stretching arms overhead, physique on display",
      "wearing board shorts, leaning against a lifeguard tower, arms crossed, confident stance, tanned",
      "wearing wet swim shorts, running a hand through wet hair, ocean behind, water drops on skin",
      "wearing fitted swim briefs, diving off a rock into the water, caught mid-air, athletic",
      "wearing board shorts low on hips, carrying a surfboard, walking on beach, sunset silhouette",
    ],
  },

  spicy_bed: {
    female: [
      "wearing black lace lingerie, lying on silk sheets, propped on one elbow, dim warm light, sultry gaze",
      "wearing a sheer silk slip, sitting on the edge of the bed, looking over shoulder, intimate lighting",
      "wearing a satin bralette and matching bottoms, sheets tangled around legs, lying on back, dreamy",
      "wearing just an oversized shirt falling off one shoulder, lying in bed, sheets around waist, morning",
      "wearing a lace bodysuit, kneeling on the bed, hair falling forward, candlelight, seductive",
      "wearing a silk robe open over lingerie, sitting against the headboard, one knee drawn up, confident",
      "wearing a camisole and shorts, lying face-down, chin on hands, looking at camera, pillows around",
      "wearing delicate lingerie, standing beside the bed, hand trailing along the sheets, silhouette light",
    ],
    male: [
      "shirtless in bed, sheets low around waist, one arm behind head, looking at camera, intense gaze",
      "wearing only boxers, lying in bed, morning light across torso, relaxed but masculine",
      "shirtless, sitting against headboard, sheets rumpled around waist, coffee mug, confident morning",
      "wearing unbuttoned pj pants, standing beside the bed, stretching, back muscles visible, golden light",
      "shirtless, lying on stomach, looking to the side, sheets at hips, warm dim bedroom lighting",
      "wearing grey briefs, standing by a window, silhouette, moody morning light, physique outlined",
      "shirtless, sitting on the bed edge, elbows on knees, head slightly down, intense and vulnerable",
      "wearing nothing but a towel at waist, lying back on the bed, wet hair from shower, steamy",
    ],
  },

  spicy_shower: {
    female: [
      "wrapped in a small towel, wet hair dripping, steamy bathroom mirror selfie, bare shoulders visible",
      "towel around body, standing in steam-filled bathroom, hand wiping the foggy mirror, dewy skin",
      "wearing just a towel loosely held, hair slicked back wet, steam rising, back partially visible",
      "stepping out of shower, towel around waist, covering chest with arm, water drops on skin, intimate",
      "wrapped in a towel, sitting on the edge of a bathtub, one leg extended, steam around, relaxed",
      "wet hair, towel turban, bare shoulders, sitting in front of a vanity, moisturizing, candlelight",
      "back to camera, towel hanging low, looking over shoulder through steam, bathroom tiles, artistic",
      "towel held in front, standing in a doorway, backlit by bathroom light, silhouette, mysterious",
    ],
    male: [
      "towel around waist, shirtless, water drops on chest and shoulders, standing in steamy bathroom",
      "just out of shower, towel low on hips, running hand through wet hair, mirror reflection, confident",
      "shirtless, towel around neck, standing at bathroom sink, wiping mirror, fresh and clean, relaxed",
      "wearing just a towel, leaning on bathroom doorframe, one hand drying hair, steam behind, casual",
      "towel at waist, both hands on the sink counter, looking in mirror, water dripping from chin",
      "fresh out of shower, drying chest with a towel, bathroom door open, bedroom light behind, warm",
      "towel around shoulders, shirtless, standing in steam, eyes closed, water on face, zen",
      "wrapped in towel, sitting on bathroom floor, back against the wall, catching breath, steam fading",
    ],
  },

  spicy_bold: {
    female: [
      "wearing a revealing bodysuit, one hand on hip, moody dramatic lighting, bold confident gaze",
      "wearing lingerie with an open silk robe, leaning in a doorway, sultry expression, backlit",
      "wearing a barely-there outfit, lying on a velvet couch, artistic pose, dramatic shadows",
      "wearing a lace bralette and high-waisted thong, standing by curtains, silhouette, mysterious",
      "wearing a sheer top and matching bottoms, sitting on a windowsill, city lights behind, daring",
      "wearing an open blazer with nothing underneath, one arm across chest, intense stare, studio lighting",
      "wearing a mesh bodysuit, lying on dark sheets, one leg bent, moody red tones, provocative",
      "wearing lingerie and heels, standing in front of a full-length mirror, hand on glass, power",
    ],
    male: [
      "shirtless in unbuttoned jeans, intense look into camera, dramatic single-source lighting",
      "wearing an open shirt showing chest, belt undone, confident masculine pose, moody background",
      "shirtless, low-rise pants, hands in pockets, strong jaw, tattoos visible, raw confidence",
      "wearing just dark boxer briefs, standing by a window, silhouette, city lights, bold",
      "shirtless, wet from rain, standing on a rooftop, jeans clinging, lightning in the sky, dramatic",
      "wearing an open leather jacket, no shirt, chain necklace, leaning on a motorcycle, edgy",
      "wearing unbuttoned dark shirt, sitting in a chair, legs spread, elbows on knees, intense",
      "shirtless, lying on a dark surface, one arm stretched overhead, studio lighting, artistic",
    ],
  },

  spicy_spa: {
    female: [
      "in a spa, towel wrapped loosely, candles and eucalyptus, reclined on a stone bench, glowing skin",
      "lying face down on a massage table, bare back visible, hot stones on spine, peaceful expression",
      "in a bath with bubbles, shoulders and collarbones visible, candles around, steam, eyes closed",
      "sitting in a sauna, towel around body, hair up, sweat glistening, flushed and relaxed",
      "standing in a hot spring, water at chest level, mountains behind, steam rising, natural beauty",
      "wrapped in a thin robe, sitting at a spa pool edge, feet in water, looking at camera, serene",
      "lying on a spa bed, face mask on, cucumbers aside, robe open at shoulders, pampered",
      "in an outdoor bath, flower petals floating, towel at chest, head tilted back, blissful",
    ],
    male: [
      "lying on spa massage table, shirtless, towel draped low on hips, candles around, eyes closed, zen",
      "in a hot tub, arms spread on the edges, steam rising, confident and relaxed, muscles visible",
      "shirtless in a spa robe left open, standing by a plunge pool, about to get in, composed",
      "sitting in a sauna, towel around waist, leaning back, sweat on chest, peaceful expression",
      "lying face down on a stone bench, hot stones on back, spa setting, steam, total relaxation",
      "standing under an outdoor shower, water cascading, surrounded by tropical plants, refreshing",
      "in a mineral pool, water at waist, leaning on the edge, mountain scenery, confident and calm",
      "wrapped loosely in a robe, sitting with legs in a foot bath, reading, spa music playing",
    ],
  },

  spicy_swimwear: {
    female: [
      "wearing a stylish high-cut one-piece, climbing out of a pool, water streaming off body, confident",
      "wearing a micro bikini, standing at pool edge, wet hair slicked back, hands on hips, powerful",
      "wearing a string bikini, lounging on a pool float, sunglasses, arm trailing in water, golden skin",
      "wearing a monokini with cutouts, sitting on pool steps, water at thighs, looking up at camera",
      "wearing a metallic bikini, standing in a cabana doorway, towel in hand, resort behind, glamorous",
      "wearing a white bikini, coming up from underwater, head back, water flying from hair, cinematic",
      "wearing a cheeky bikini, lying on the pool deck, chin on crossed arms, legs kicked up, playful",
      "wearing a high-waisted bikini, standing at a rooftop infinity pool, city skyline, powerful silhouette",
    ],
    male: [
      "wearing fitted swim briefs, standing at pool edge, about to dive in, athletic build, sun on skin",
      "wearing low-rise board shorts only, emerging from pool, water running off shoulders, shaking hair",
      "wearing swim trunks, sitting on the pool edge, legs in water, leaning back on hands, relaxed",
      "wearing speedo briefs, mid-dive into the pool, athletic form, splash frozen, dynamic",
      "wearing board shorts, floating on his back in the pool, arms spread, eyes closed, peaceful",
      "wearing tight swim shorts, doing laps, mid-stroke, water splashing, athletic and focused",
      "wearing swim trunks, standing on a diving board, bouncing, about to jump, grinning, playful",
      "wearing fitted swim shorts, leaning on a pool bar, drink in hand, resort setting, charming",
    ],
  },

  spicy_sun: {
    female: [
      "sunbathing in a bikini on a beach towel, golden tan, one arm shielding eyes, lazy afternoon",
      "lying in the sun in a barely-there bikini, sunglasses, oiled skin glistening, magazine nearby",
      "on a lounge chair at a resort pool, swimsuit, cold drink beside her, hat over face, dozing",
      "lying on a rooftop in a bikini, city below, tanning, music playing from a speaker, carefree",
      "sunbathing on a boat deck, bikini, legs stretched out, one arm dangling over the side, serene",
      "lying on warm rocks by the sea, swimsuit, eyes closed, waves lapping, natural sun worship",
      "sunbathing face down, bikini top untied, back exposed to sun, peaceful, beach sounds",
      "lying on a blanket in a meadow, sundress hiked up, legs in the sun, reading, wildflowers around",
    ],
    male: [
      "sunbathing shirtless on a towel, swim shorts, tan skin, sunglasses, arms crossed behind head",
      "lying on a pool lounge chair, shirtless, one leg crossed over the other, reading, peaceful",
      "stretched out on sand, board shorts, one arm behind head, other holding a cold drink, eyes closed",
      "lying on a boat deck, shirtless, sun on face, one arm dangling over the side, ocean everywhere",
      "sunbathing on a rooftop, swim trunks, city panorama, skin bronzed, music playing nearby",
      "lying on warm rocks by a lake, swim shorts, air-drying after a swim, peaceful, nature sounds",
      "lying in a hammock, shirtless, one leg hanging off, dappled sunlight through trees, napping",
      "sunbathing on a towel in a park, shorts and no shirt, book over face, lazy summer afternoon",
    ],
  },

  spicy_morning: {
    female: [
      "just woke up in bed, wearing a silk camisole, messy hair across pillow, soft morning light, sleepy",
      "wearing an oversized shirt falling off shoulder, sitting on bed edge, rubbing eyes, intimate morning",
      "lying in tangled sheets, minimal clothing visible, warm sun streaking across skin, peaceful",
      "wearing a lace bralette, standing by window, wrapped in a blanket at waist, looking at sunrise",
      "wearing just a long tee, walking to the kitchen, bare legs, morning-after hair, coffee calling",
      "in bed, sheets pulled to chest, one strap fallen, looking at camera, warm lazy morning gaze",
      "wearing silk shorts and a crop top, stretching in bed, arching back, golden morning light",
      "wearing a sheer nightgown, standing in a doorway, backlit by bedroom window, dreamy silhouette",
    ],
    male: [
      "just woke up, shirtless in bed, sheets around waist, one arm behind head, morning light on skin",
      "morning stretch, shirtless, joggers low, standing by a window, sun warming his chest, yawning",
      "lying in bed, bare chest, one arm stretched to the side, lazy morning expression, warm tones",
      "wearing nothing but sweatpants, standing in kitchen doorway, rubbing face, barely awake, cute",
      "shirtless, sitting up in bed, sheets pooled at waist, reaching for phone on nightstand, bleary",
      "wearing briefs, standing at the bathroom mirror, splashing water on face, morning routine start",
      "lying on stomach, sheets low, back muscles in morning light, face buried in pillow, peaceful",
      "shirtless, sitting on bed edge, coffee mug in hand, morning sunlight, quiet contemplative moment",
    ],
  },
};

// Fallback for subcategories not in the pool
const FALLBACK: { female: string[]; male: string[] } = {
  female: [
    "wearing a casual but stylish outfit, natural relaxed pose, warm lighting",
    "wearing a chic everyday look with accessories, standing confidently, soft background",
    "wearing something comfortable but put-together, genuine expression, good light",
    "wearing a trendy outfit, leaning against something, effortless vibe",
  ],
  male: [
    "wearing a clean casual outfit, relaxed confident stance, natural lighting",
    "wearing a simple but sharp look, hands in pockets, warm background",
    "wearing something relaxed but intentional, genuine expression, good light",
    "wearing an everyday outfit, leaning on something, easy confidence",
  ],
};

/**
 * Pick a random outfit+pose combo for a subcategory + gender.
 */
export function pickOutfit(subcategory: string, gender: string): string {
  const isFemale = gender === "female" || gender === "woman";
  const genderKey: Gender = isFemale ? "female" : "male";
  const pool = COMBOS[subcategory]?.[genderKey] ?? FALLBACK[genderKey];
  return pool[Math.floor(Math.random() * pool.length)];
}
