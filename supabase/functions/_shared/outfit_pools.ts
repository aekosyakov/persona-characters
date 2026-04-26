// supabase/functions/_shared/outfit_pools.ts
// Random outfit + pose combos per photo subcategory + gender.
// Each entry is a complete "wearing X, doing Y" string — outfit AND pose together.
// 6-8 variants per subcategory to avoid pattern repetition.

type Gender = "female" | "male";

const COMBOS: Record<string, { female: string[]; male: string[] }> = {

  // ═══════════════════════════════════════════════════════════════════
  // SELFIE
  // ═══════════════════════════════════════════════════════════════════

  selfie_mirror: {
    female: [
      "wearing a fitted white tee and high-waisted jeans, mirror selfie in a hallway, phone in hand, casual confidence",
      "wearing a cropped leather jacket over a floral blouse, full-length mirror selfie, one hip cocked, smirk",
      "wearing a soft lilac cardigan over a tank top, bathroom mirror selfie, warm overhead light, peace sign",
      "wearing a denim jacket over a striped crop top, elevator mirror, caught mid-pose, hair tossed",
      "wearing a linen button-up tucked into wide-leg pants, bedroom mirror with fairy lights reflected, relaxed stance",
      "wearing a vintage band tee and mom jeans, mirror selfie in a fitting room, checking the outfit, approving nod",
      "wearing a matching co-ord set, hallway mirror, morning light from a window, heading out energy",
      "wearing an off-shoulder sweater and leather skirt, gym mirror after hours, phone half-covering face, effortless",
    ],
    male: [
      "wearing a fitted black tee and dark jeans, bathroom mirror selfie, clean background, relaxed smirk",
      "wearing an open flannel over a white henley, full-length mirror in hallway, hands adjusting collar",
      "wearing a navy crew neck sweater, elevator mirror, phone at chest level, easy confidence",
      "wearing a bomber jacket over a graphic tee, bedroom mirror, fairy lights behind, heading out",
      "wearing a linen button-up with top buttons undone, gym mirror post-workout, slight flex, grin",
      "wearing a plain white tee and chinos, fitting room mirror, checking the fit, nodding approval",
      "wearing a dark hoodie and joggers, bathroom mirror, hood half-up, moody but friendly",
      "wearing a fitted polo, hallway mirror, morning light, clean and sharp, ready to go",
    ],
  },

  selfie_woke_up: {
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

  selfie_night_out: {
    female: [
      "wearing a black mini dress and heels, walking on a neon-lit street, looking back at camera",
      "wearing a satin top and dark jeans, leaning on a bar, smoky eye makeup, dim amber lighting",
      "wearing a sparkly crop top and leather pants, dancing in a club, caught mid-spin, lights streaking",
      "wearing a fitted blazer as a dress, standing under a streetlight, city at night behind her",
      "wearing a mesh top and high-waisted pants, sitting on a rooftop at night, city glowing below",
      "wearing a velvet dress, stepping out of a taxi, one heel on the curb, street reflections",
      "wearing statement earrings and dark outfit, selfie in a restaurant bathroom mirror, moody lighting",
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

  selfie_golden_hour: {
    female: [
      "wearing a flowing maxi dress, standing on a cliff, warm light painting her silhouette",
      "wearing a linen blouse and wide-leg pants, walking on a path, golden backlight in hair",
      "wearing a cropped sweater and skirt, sitting on a wall, legs dangling, sun melting behind buildings",
      "wearing a sundress, arms outstretched, spinning slowly, sunset sky exploding with color",
      "wearing a tank top and jeans, sitting on a bench, watching the sun go down, peaceful profile",
      "wearing a silk scarf and light dress, hair blowing, catching the last rays, dreamy expression",
      "wearing an off-shoulder top, leaning on a fence, fields behind, golden amber everywhere",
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
      "wearing a leather jacket, rain-slicked hair, leaning under a shop awning, moody lighting",
      "wearing a wool overcoat and scarf, walking briskly, umbrella in hand, puddles splashing",
      "wearing a flannel and jeans, standing in a doorway, watching the downpour, relaxed",
      "wearing a rain jacket half-zipped, jogging through a park in the rain, laughing",
      "wearing a dark sweater, sitting on covered steps, elbows on knees, rain streaming off the roof",
    ],
  },

  selfie_cafe: {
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

  selfie_cozy_home: {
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

  selfie_late_night: {
    female: [
      "wearing an oversized band tee, sitting at a desk, laptop glow on face, burning midnight oil",
      "wearing a silk camisole, standing on a balcony at night, city lights below, contemplative",
      "wearing a hoodie and shorts, raiding the fridge at midnight, caught in the fridge light, guilty grin",
      "wearing a tank top and sweatpants, lying on the couch, TV glow, half-asleep, cozy chaos",
      "wearing a soft robe, sitting in a window seat, streetlights outside, everyone else asleep",
      "wearing pajama shorts, standing in the kitchen, making instant noodles at 2am, messy bun",
      "wearing an oversized cardigan, feet tucked under, reading on the couch, single lamp on",
    ],
    male: [
      "wearing a dark hoodie, sitting at a desk, dual monitor glow, coding or gaming, 2am focus",
      "wearing sweatpants and no shirt, standing on a balcony, city lights, contemplative late night",
      "wearing an old tee and boxers, raiding the fridge at midnight, kitchen light spilling out",
      "wearing joggers and a tank, lying on the couch, controller in hand, late-night gaming session",
      "wearing a hoodie, sitting on fire escape, cigarette or drink, city humming below, reflective",
      "wearing a flannel over bare chest, making coffee at 3am, can't sleep, warm kitchen light",
      "wearing a plain tee, sitting on the floor, back against the bed, headphones on, music at midnight",
    ],
  },

  selfie_no_makeup: {
    female: [
      "wearing a cozy oversized sweater, no makeup, freckles visible, morning light, genuine warm smile",
      "wearing a plain white tee, fresh-faced after skincare, dewy skin, bathroom mirror, natural",
      "wearing a soft robe, bare face, damp hair from shower, standing by a window, peaceful glow",
      "wearing a tank top, no makeup, lying in bed, natural light on bare skin, raw and real",
      "wearing an oversized flannel, no filter, messy bun, sitting on the porch, coffee in hand",
      "wearing a casual hoodie, fresh face, glasses on, studying at a desk, authentic and charming",
      "wearing a simple crop top, no makeup, hair down, sitting cross-legged, natural beauty",
    ],
    male: [
      "wearing a plain crew neck tee, fresh face, natural skin texture, morning light, genuine",
      "wearing a soft henley, no products, messy morning hair, kitchen table, coffee, authentic",
      "wearing a simple tank top, bare face, standing by a window, freckles and stubble visible",
      "wearing a casual hoodie, glasses on, unfiltered and real, desk light, studying",
      "wearing a flannel, natural look, sitting on porch steps, morning sun, relaxed and real",
      "wearing a worn tee, no styling, wind-tousled hair, outdoor light, honest and effortless",
      "wearing nothing fancy, plain tee, raw natural look, warm lamp light, end of day unwind",
    ],
  },

  selfie_messy_hair: {
    female: [
      "wearing a cozy oversized sweater, wild bedhead, laughing, morning light, not even trying",
      "wearing a tank top, wind-blown hair everywhere, outdoor, grinning through the chaos",
      "wearing a crop hoodie, post-workout messy ponytail falling apart, sweaty, real and cute",
      "wearing a flannel, messy bun half-collapsed, lying on a couch, couldn't care less, charming",
      "wearing a rain jacket, rain-soaked hair sticking to face, dramatic and beautiful",
      "wearing a casual tee, hat-hair aftermath, just pulled off a beanie, laughing at herself",
      "wearing a knit cardigan, tousled curls everywhere, sitting in bed, cozy chaos energy",
    ],
    male: [
      "wearing a plain tee, epic bedhead, just rolled out of bed, squinting, adorable mess",
      "wearing a hoodie, wind-destroyed hair, walking outside, laughing about it, carefree",
      "wearing a tank top, post-gym sweat-soaked hair, towel around neck, couldn't care less",
      "wearing a flannel, beanie-hair disaster, just took off a hat, rubbing his head, amused",
      "wearing a rain-damp jacket, wet messy hair, standing in a doorway, moody but handsome",
      "wearing a casual henley, sleep-tousled hair, morning kitchen, pouring coffee, zero effort",
      "wearing a sweater, windswept hair on a rooftop, city behind, not fighting it, cool",
    ],
  },

  selfie_before_going_out: {
    female: [
      "wearing a half-zipped dress, mirror check, jewelry in one hand, anticipation energy",
      "wearing the final outfit, statement heels on, one last twirl in the mirror, confident smile",
      "wearing a robe, hair styled but makeup half-done, vanity cluttered, mid-process chaos",
      "wearing a nice top and jeans, keys in hand, one last selfie at the door, ready to go",
      "wearing a blazer, adjusting earrings in the bathroom mirror, finishing touches",
      "wearing the going-out outfit, trying two shoe options, clothes scattered on bed behind",
      "wearing a slip dress, applying perfume, standing in the hallway, warm lamp light, excited",
    ],
    male: [
      "wearing a dark button-up, adjusting collar in mirror, sleeves being rolled, almost ready",
      "wearing a fitted jacket, checking hair one last time, keys and wallet on the table, heading out",
      "wearing a nice shirt, spraying cologne, bathroom counter, getting ready energy",
      "wearing a blazer over a tee, mirror selfie at the door, one hand on the handle, let's go",
      "wearing a fresh outfit, sitting on the bed, tying shoes, almost done, excited",
      "wearing a clean dark shirt, hair freshly styled, checking the look from the side, approving nod",
      "wearing the going-out fit, pocket check, phone-wallet-keys, hallway, door about to open",
    ],
  },

  selfie_after_gym: {
    female: [
      "wearing a sports bra and high-waisted leggings, gym mirror, catching breath, post-workout glow",
      "wearing a fitted tank and running shorts, sitting on a bench, towel around neck, endorphin high",
      "wearing a matching workout set in deep green, stretching against a mirror, earbuds in",
      "wearing a crop hoodie and bike shorts, flexing in a mirror selfie, slight grin",
      "wearing a racerback top and joggers, wiping sweat with forearm, flushed and proud",
      "wearing a compression top and leggings, standing with hands on hips, confident after workout",
      "wearing a zip-up sports jacket half-open, sitting on gym floor, water bottle nearby, relaxed",
    ],
    male: [
      "wearing a compression tee and athletic shorts, just finished a pull-up set, catching breath",
      "wearing a sleeveless hoodie and joggers, sitting on a weight bench, post-set, towel on shoulder",
      "wearing a fitted tank top and basketball shorts, flexing casually in mirror, slight grin",
      "wearing a dry-fit shirt and training pants, stretching, one arm across chest, cooling down",
      "wearing a cutoff tee showing arms, post-deadlift, chalk on hands, adrenaline still going",
      "wearing athletic shorts and compression top, arms crossed, post-workout pump, confident",
      "wearing a hoodie with sleeves pushed up, sitting on stairs outside gym, headphones on, cooling down",
    ],
  },

  selfie_in_bed: {
    female: [
      "wearing a soft oversized tee, lying in pillows, phone held above, cozy sheets, warm lamp light",
      "wearing a silk camisole, propped up on pillows, blanket to chin, watching something, peaceful",
      "wearing a tank top, face half in pillow, one eye peeking at camera, lazy and comfortable",
      "wearing pajama shorts, sitting in bed with knees up, phone in hand, evening wind-down",
      "wearing an oversized hoodie, tangled in sheets, stretching, afternoon nap energy",
      "wearing a sleep shirt, under the covers, just face and messy hair peeking out, cozy refuge",
      "wearing a cozy cardigan, sitting up in bed, reading a book, soft bedside lamp, peaceful evening",
    ],
    male: [
      "wearing a plain tee, lying in bed, one arm behind head, looking at ceiling, warm lamp light",
      "wearing a soft henley, propped up on pillows, phone in hand, evening scroll, relaxed",
      "wearing a tank top, face half-buried in pillow, one eye open, lazy afternoon energy",
      "wearing joggers, sitting in bed with laptop on knees, blanket around waist, focused but cozy",
      "wearing an old hoodie, tangled in sheets, stretching out, just woke from a nap, groggy smile",
      "wearing a worn band tee, under covers up to chest, looking at camera, soft bedside light",
      "wearing a thermal long-sleeve, sitting up in bed, coffee mug on nightstand, morning quiet",
    ],
  },

  selfie_walk: {
    female: [
      "wearing a sundress and white sneakers, walking on a tree-lined path, dappled sunlight on face",
      "wearing jeans and a light blouse, strolling through a park, golden afternoon light",
      "wearing a denim jacket and shorts, walking along a river, wind in hair, peaceful expression",
      "wearing a maxi skirt and tank top, walking through a neighborhood, cherry blossoms falling",
      "wearing athletic wear, mid-jog on a park trail, earbuds in, focused and energized",
      "wearing a floral romper, walking on a cobblestone street, exploring a new area, curious",
      "wearing a crop top and bike shorts, walking on a boardwalk, ocean in the distance, breezy",
    ],
    male: [
      "wearing a casual polo and chinos, walking through a park, sunlight through the trees, relaxed",
      "wearing a light jacket and jeans, walking a dog on a path, laughing at the dog pulling ahead",
      "wearing a fitted tee and shorts, strolling along a river, hands in pockets, easy pace",
      "wearing running gear, paused on a trail, catching breath, scenic view behind, accomplished",
      "wearing a flannel and jeans, walking through an autumn neighborhood, leaves crunching underfoot",
      "wearing a simple tee and cap, walking through a city, headphones on, in-the-zone energy",
      "wearing a sweater and chinos, evening walk, streetlights coming on, cooling air, reflective",
    ],
  },

  selfie_windy: {
    female: [
      "wearing a light dress, wind whipping hair everywhere, laughing, barely keeping it together",
      "wearing a fitted jacket, wind blowing scarf dramatically, squinting, rooftop with city below",
      "wearing a casual tee and skirt, seaside wind, salt air, hair flying, raw elemental beauty",
      "wearing an oversized cardigan, autumn wind swirling leaves around, one hand holding hair back",
      "wearing a puffy jacket and beanie, storm winds picking up, dramatic clouds behind, intense",
      "wearing a linen blouse, wind catching the fabric, standing on a hill, hair in wild motion",
      "wearing a trench coat, wind pulling it open, walking on a bridge, cinematic chaos",
    ],
    male: [
      "wearing a light jacket, wind messing up his hair completely, laughing about it, rooftop",
      "wearing a fitted tee, seaside wind, squinting, waves crashing behind, raw and alive",
      "wearing a denim jacket, autumn wind, leaves swirling, collar popped, walking into it",
      "wearing a hoodie, storm approaching, dramatic sky, wind pulling the hood, intense",
      "wearing a thin sweater, hilltop wind, looking into the distance, hair everywhere, cinematic",
      "wearing an open flannel, wind catching it like a cape, standing on a pier, arms spread",
      "wearing a parka, strong wind, scarf flying, city street, determined stride into the gust",
    ],
  },

  selfie_tired: {
    female: [
      "wearing a rumpled hoodie, dark circles visible, coffee not helping, slumped at a desk, relatable",
      "wearing a cozy sweater, exhausted after a long day, curled on the couch, dead expression, half-smile",
      "wearing pajamas, sleepy eyes, yawning, lying in bed, fighting to stay awake, phone slipping",
      "wearing a wrinkled tee, lying flat on the floor, staring at ceiling, done with everything",
      "wearing a travel outfit, post-flight exhaustion, luggage nearby, jetlag written on her face",
      "wearing an oversized shirt, tired but trying to smile, kitchen table, just got home from work",
      "wearing a tank top, chin on desk, eyes barely open, laptop screen reflecting, burning out",
    ],
    male: [
      "wearing a wrinkled button-up, tie loosened, sitting on the couch, eyes glazed, after work crash",
      "wearing a hoodie, dark circles, coffee in hand but empty, desk covered in papers, defeated",
      "wearing joggers and an old tee, lying face-down on bed, one shoe still on, completely done",
      "wearing a crumpled shirt, slumped in a chair, staring at nothing, exhaustion personified",
      "wearing a casual outfit, post-travel exhaustion, bag still on shoulder, dead on his feet",
      "wearing a tank top, sitting on the floor, back against the wall, head back, burnt out",
      "wearing sweatpants, lying on the couch, arm over eyes, barely functioning, relatable",
    ],
  },

  selfie_haircut: {
    female: [
      "wearing a salon cape, fresh cut just revealed, mirror selfie at the salon, excited smile",
      "wearing a casual tee, brand-new bangs, touching them nervously, bathroom mirror, loving it",
      "wearing a fitted top, fresh blowout, bouncy hair, walking out of the salon, feeling amazing",
      "wearing a nice blouse, new hair color reveal, side-by-side with the old, dramatic difference",
      "wearing an off-shoulder sweater, freshly layered hair, flipping it for the camera, giddy",
      "wearing a leather jacket, pixie cut or bold chop, feeling transformed, confident gaze",
      "wearing a simple dress, fresh salon curls, still has that salon-perfect bounce, twirling a strand",
    ],
    male: [
      "wearing a plain tee, fresh fade, barber mirror selfie, clean and sharp, feeling brand new",
      "wearing a casual jacket, new hairstyle, running a hand through it, can't stop touching it",
      "wearing a button-up, fresh cut, side profile to show the shape, barber shop in background",
      "wearing a hoodie, just left the barber, walking down the street, confidence radiating",
      "wearing a fitted polo, fresh lineup, checking it in a car mirror, nodding approval",
      "wearing a dark tee, dramatically different new style, before-and-after energy, big change",
      "wearing a casual outfit, salon-fresh hair, styled perfectly, heading out, feeling unstoppable",
    ],
  },

  selfie_pet: {
    female: [
      "sitting on a couch with pet on lap, wearing a soft sweater, both looking at camera, warm light",
      "lying on the floor face-to-face with pet, wearing a casual tee, laughing, pet licking face",
      "standing in a park, pet on leash, wearing athletic clothes, both mid-walk, happy energy",
      "sitting in bed, pet curled up beside, wearing pjs, reading, cozy morning scene",
      "wearing an oversized hoodie, holding a small pet up to the camera, matching sleepy expressions",
      "wearing a sundress, sitting on the grass, pet running around, catching the pet mid-play",
    ],
    male: [
      "sitting on steps, pet beside him, wearing a casual jacket, one arm around the pet, proud",
      "lying on the grass, pet lying on his chest, wearing a tee, both eyes closed, peaceful",
      "walking on a trail, pet running ahead, wearing hiking gear, laughing at the pet's energy",
      "sitting on a couch, pet on his lap, wearing a hoodie, watching TV, lazy afternoon",
      "wearing a flannel, kneeling down, pet jumping up on him, park setting, pure joy",
      "wearing a tee and shorts, playing tug-of-war with pet, backyard, both fully committed",
    ],
  },

  // ═══════════════════════════════════════════════════════════════════
  // OUTFIT (full body focus)
  // ═══════════════════════════════════════════════════════════════════

  outfit_today: {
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

  outfit_streetwear: {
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

  outfit_date_night: {
    female: [
      "wearing a fitted black dress and heels, standing at a restaurant entrance, candlelight spilling out, anticipation",
      "wearing a satin blouse tucked into a tailored skirt, holding a clutch, stepping out of a car, elegant",
      "wearing a velvet top and high-waisted trousers, bar setting, dim warm light, alluring stance",
      "wearing a slip dress with a cashmere wrap, walking on a cobblestone street, string lights above",
      "wearing a lace top and leather pants, standing on a corner waiting, city lights reflecting, excited",
      "wearing a structured mini dress, checking her reflection in a shop window, last-minute adjustment",
      "wearing a silk camisole and blazer, seated at a candlelit table, wine glass, intimate setting",
    ],
    male: [
      "wearing a dark button-up and fitted trousers, standing at a restaurant door, holding it open, sharp",
      "wearing a blazer over a turtleneck, walking toward a venue, city at night, confident stride",
      "wearing a crisp white shirt and dark jeans, bar counter, ordering drinks, warm amber light",
      "wearing a cashmere sweater and chinos, seated at a candlelit table, intimate dinner setting",
      "wearing a fitted vest and open-collar shirt, standing on a bridge, river lights below, romantic",
      "wearing a silk shirt and dark pants, stepping out of a car, restaurant valet behind, smooth",
      "wearing a dark suit without tie, walking through a night market, shopping for her, thoughtful",
    ],
  },

  outfit_cozy: {
    female: [
      "wearing an oversized cable-knit sweater and fuzzy socks, curled up on a couch, blanket everywhere, warm lamp",
      "wearing a matching fleece loungewear set, sitting in an armchair with tea, reading, peaceful",
      "wearing a long cardigan over a tank and soft joggers, standing by a window, rainy day outside",
      "wearing a chunky knit dress and knee-high socks, sitting by a fireplace, wrapped in warmth",
      "wearing a sherpa-lined hoodie and leggings, lying on a rug, fairy lights above, ultimate comfort",
      "wearing a cashmere wrap and lounge pants, standing in the kitchen, making cocoa, cozy evening",
      "wearing an oversized flannel and boy shorts, sitting cross-legged on the bed, pillow in lap",
    ],
    male: [
      "wearing a thick knit sweater and joggers, lying on the couch, blanket over legs, movie playing",
      "wearing a sherpa-lined hoodie and sweatpants, sitting in an armchair, coffee, morning paper",
      "wearing a soft flannel and lounge pants, standing at the stove, making soup, warm kitchen light",
      "wearing a cashmere crew neck and wool socks, reading in bed, pillows stacked, warm lamp",
      "wearing an oversized cable-knit and shorts, sitting by a window, rain pattering, tea in hand",
      "wearing a fleece pullover and joggers, lying on a rug, dog nearby, fireplace crackling",
      "wearing a worn college hoodie and flannel pants, on the couch, controller in hand, ultimate chill",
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
      "wearing a well-fitted blazer over a dark turtleneck, gallery opening, wine glass, sophisticated",
      "wearing a linen suit in light tan, outdoor wedding vibes, pocket square, relaxed elegance",
    ],
  },

  outfit_suit: {
    female: [
      "wearing a sharply tailored power suit in black, walking through a lobby, briefcase in hand, commanding",
      "wearing a pastel pantsuit with pointed heels, standing at a conference table, arms crossed, boss energy",
      "wearing a double-breasted blazer and wide-leg trousers, striding down a corridor, full body, sharp",
      "wearing a fitted suit with a silk camisole underneath, adjusting cufflinks, mirror check, polished",
      "wearing a pinstripe suit with loafers, standing on city steps, coffee in hand, morning power",
      "wearing a velvet blazer suit, standing at a gallery opening, champagne, evening confidence",
      "wearing an oversized suit styled with sneakers, street-level, hands in pockets, modern cool",
    ],
    male: [
      "wearing a navy three-piece suit, walking on a city street, polished shoes, morning confidence",
      "wearing a charcoal suit with no tie, open collar, standing in a modern office, relaxed power",
      "wearing a black suit, adjusting the cuff, standing in a hotel lobby, full body, precise",
      "wearing a fitted pinstripe suit, walking through a revolving door, briefcase, determined stride",
      "wearing a linen suit in light grey, standing at an outdoor event, sun on shoulders, easy elegance",
      "wearing a dark double-breasted suit, hands in pockets, leaning on a wall, brooding confidence",
      "wearing a tailored suit with turtleneck underneath, leaving a theater, night crowd, sophisticated",
    ],
  },

  outfit_all_black: {
    female: [
      "wearing black leather pants and a black turtleneck, walking on a city street, sleek and sharp",
      "wearing a black midi dress with black boots, standing against a white wall, dramatic contrast",
      "wearing a black blazer over a black silk top and black trousers, urban night setting, mysterious",
      "wearing black jeans, black crop top, black leather jacket, standing at a subway entrance, edgy",
      "wearing an all-black knit outfit, walking through a gallery, monochrome minimalist energy",
      "wearing a black catsuit with a long coat, city at night, blending into shadows, powerful",
      "wearing a black slip skirt and black cashmere sweater, gold jewelry as the only contrast, elegant",
    ],
    male: [
      "wearing a black turtleneck and black jeans, black boots, walking on a wet street, noir vibes",
      "wearing an all-black suit, no tie, standing in a doorway, dramatic single-source light",
      "wearing a black hoodie, black joggers, black sneakers, leaning on a wall, understated cool",
      "wearing a black leather jacket over a black tee, dark denim, standing at a bar, brooding",
      "wearing a black overcoat over a black sweater, city at night, walking, silhouette energy",
      "wearing all black athletic wear, standing on a rooftop, city below, dark and focused",
      "wearing a black shirt and black trousers, gallery setting, arms crossed, editorial feel",
    ],
  },

  outfit_oversized: {
    female: [
      "wearing an enormous knit sweater that swallows her, hands barely poking out, cozy street walk",
      "wearing an oversized blazer as a dress, bare legs, chunky boots, city sidewalk, fashion-forward",
      "wearing baggy wide-leg jeans and a huge vintage tee, knotted at one side, effortlessly cool",
      "wearing an oversized puffer jacket, tiny underneath, walking through a market, drowning in fabric",
      "wearing a massive hoodie and bike shorts, sneakers, standing at a crosswalk, comfortable chic",
      "wearing an oversized flannel dress, belt at waist, boots, autumn street, layered and warm",
      "wearing enormous cargo pants and a cropped oversized tee, skate park, relaxed stance",
    ],
    male: [
      "wearing an oversized hoodie and baggy pants, fresh kicks, standing on a corner, streetwear energy",
      "wearing a huge vintage crewneck and wide jeans, walking through a flea market, relaxed",
      "wearing an oversized bomber jacket over everything, hands in pockets, easy swagger",
      "wearing baggy cargo pants and an enormous graphic tee, leaning on a railing, nonchalant",
      "wearing an oversized knit sweater and loose trousers, sitting on steps, sleeves over hands, cozy",
      "wearing an enormous flannel as a jacket, plain tee underneath, walking in autumn, leaves falling",
      "wearing an oversized trench coat, jeans cuffed, boots, striding through rain, dramatic",
    ],
  },

  outfit_party: {
    female: [
      "wearing a sequin top and black leather pants, standing at a club entrance, neon lights, ready to go",
      "wearing a little black dress with statement earrings, catching a taxi, city at night, glamorous",
      "wearing a metallic halter top and high-waisted skirt, mid-laugh in a group, sparkly lights behind",
      "wearing a velvet crop top and tailored trousers, posing against a wall with string lights, bold lipstick",
      "wearing a satin mini dress, stepping out of an elevator, disco ball reflections, confident",
      "wearing a lace bodysuit with a blazer, standing at a DJ booth, arms up, electric energy",
      "wearing a glittery tube top and jeans, dancing, fairy lights everywhere, celebration vibes",
    ],
    male: [
      "wearing a dark silk shirt and slim trousers, standing at a bar, drink in hand, dim warm lighting",
      "wearing a black turtleneck and blazer, arriving at a party, city nightlife behind him",
      "wearing a patterned short-sleeve shirt and dark pants, mid-conversation, expressive hand gesture",
      "wearing a leather jacket over a fitted tee, sitting in a booth, one arm on the backrest, cool",
      "wearing an unbuttoned dark shirt and chain necklace, dancing, neon glow, caught in motion",
      "wearing a fitted vest over a dark henley, standing at a rooftop party, skyline behind",
      "wearing a crisp white shirt with rolled sleeves, laughing, holding a cocktail, fairy lights",
    ],
  },

  outfit_casual: {
    female: [
      "wearing a fitted white tee and high-waisted jeans, clean sneakers, walking on a sunny sidewalk, effortless",
      "wearing a linen button-up tucked into wide-leg pants, coffee in hand, morning street, natural",
      "wearing a casual sundress and sandals, browsing a farmers market, tote bag on shoulder",
      "wearing a denim jacket over a striped tee, walking through a park, sunlight, relaxed smile",
      "wearing a simple knit top and mom jeans, sitting on a bench, reading on her phone, easy vibe",
      "wearing a crop tank and midi skirt, standing outside a bookshop, leafy street, pleasant day",
      "wearing a soft hoodie and leggings, walking with headphones on, coffee cup, neighborhood stroll",
    ],
    male: [
      "wearing a plain crew neck and chinos, walking on a sunny street, sunglasses, easy stride",
      "wearing a casual button-up and shorts, sitting at an outdoor cafe, morning coffee, relaxed",
      "wearing a fitted tee and jeans, standing at a crosswalk, hands in pockets, everyday cool",
      "wearing a light jacket over a henley, walking through a park, nothing rushed, calm energy",
      "wearing a polo and clean jeans, browsing a market, bag in hand, weekend vibes",
      "wearing a simple sweater and dark pants, standing outside a coffee shop, door held open",
      "wearing a flannel and joggers, walking through the neighborhood, headphones on, weekend mode",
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
    ],
    male: [
      "wearing a light polo and chino shorts with boat shoes, walking on a marina, sailboats behind",
      "wearing a linen shirt and shorts, sandals, sitting at a beachside bar, cold beer, relaxed",
      "wearing a fitted tee and light pants with sunglasses on head, riding a scooter, European town",
      "wearing a camp collar shirt and shorts, walking through a street market, trying food samples",
      "wearing swim trunks and an open button-up, standing on a dock, lake behind, summer camp vibes",
      "wearing a tank top and jogger shorts, playing volleyball on a beach, mid-spike, athletic",
      "wearing a guayabera shirt and linen pants, standing at a sunset viewpoint, tropical trees",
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
    ],
    male: [
      "wearing a heavy peacoat and scarf, leather boots, walking through a snowy city square",
      "wearing a down jacket and beanie, hands in pockets, standing on a bridge, frozen river below",
      "wearing a wool overcoat over a thick sweater, walking through a winter market, warm drink",
      "wearing a shearling jacket and jeans, chopping wood outside a cabin, snow everywhere, rugged",
      "wearing a quilted vest over a flannel, standing by a truck, mountains in background, cold morning",
      "wearing a long dark coat, walking alone on a snowy path, streetlights, cinematic mood",
      "wearing a turtleneck and blazer, standing by a fireplace, glass of wine, indoor winter evening",
    ],
  },

  outfit_home: {
    female: [
      "wearing an oversized hoodie and fuzzy socks, curled up on a couch, blanket, warm lamp light",
      "wearing matching pajama set, standing in kitchen making tea, morning routine, messy hair",
      "wearing a big knit cardigan over a tank and lounge pants, reading in a window seat",
      "wearing a sleep shirt and slippers, lying on the floor with legs up on the couch, scrolling phone",
      "wearing a cropped sweatshirt and joggers, doing a face mask, sitting cross-legged on bed",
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
    ],
  },

  outfit_elegant: {
    female: [
      "wearing a velvet blazer over a silk camisole with stilettos, standing at a restaurant entrance",
      "wearing a floor-length slit dress in deep burgundy, walking up stone steps, gown trailing",
      "wearing a fitted jumpsuit in black with bold gold jewelry, standing in a hotel lobby, full body",
      "wearing a beaded cocktail dress, sitting at a piano bar, legs crossed, heels visible",
      "wearing a structured gown with one shoulder, standing on a balcony, city night behind",
      "wearing a satin two-piece set, walking through a gallery opening, champagne in hand",
      "wearing a lace midi dress and pointed heels, stepping out of an elevator, confident",
    ],
    male: [
      "wearing a tailored navy suit with white shirt, no tie, walking into a restaurant, confident",
      "wearing a silk shirt and dress pants, polished shoes, standing at a cocktail bar, one arm resting",
      "wearing all black — turtleneck, blazer, slim pants — standing in a dimly lit venue, sharp",
      "wearing a three-piece suit, sitting in a leather chair, glass of whiskey, dark wood surroundings",
      "wearing a dark blazer and open-collar shirt, leaving a theater, night crowd behind",
      "wearing a fitted vest and dress shirt, rolling sleeves, standing at an event, relaxed elegance",
      "wearing a dinner jacket, standing on a terrace, city night view, untied bow tie, end of night",
    ],
  },

  outfit_minimal: {
    female: [
      "wearing a plain white tee and tailored trousers, clean white sneakers, modern gallery backdrop, crisp",
      "wearing a neutral-tone midi dress with no accessories, standing against a concrete wall, understated",
      "wearing a simple black tank and wide-leg linen pants, minimal gold chain, architectural hallway",
      "wearing a capsule-wardrobe outfit — fitted top, straight jeans, clean lines, no clutter, museum steps",
      "wearing a silk blouse tucked into a pencil skirt, nothing extra, standing in an open space, elegant simplicity",
      "wearing a monochrome outfit in beige, clean silhouette, hands in pockets, neutral studio-like wall",
      "wearing a structured coat over a simple base, no scarf or bag, walking, letting the fabric speak",
    ],
    male: [
      "wearing a plain fitted tee and clean dark jeans, white sneakers, standing against a light wall, simple and sharp",
      "wearing a neutral crew neck and tailored trousers, no accessories, modern corridor, understated",
      "wearing a monochrome outfit in navy, clean fit, hands behind back, gallery space, quiet confidence",
      "wearing a simple button-up tucked into chinos, no tie no jacket, standing in daylight, pared-down elegance",
      "wearing a cashmere sweater and well-fitted pants, nothing extra, architectural background, capsule wardrobe",
      "wearing a basic tee and structured coat, clean shoes, walking through a plaza, minimal and intentional",
      "wearing a dark long-sleeve and slim pants, standing in a doorway, no clutter, clean lines, editorial feel",
    ],
  },

  outfit_office: {
    female: [
      "wearing a fitted blazer and tailored trousers, walking through a modern office hallway, coffee in hand",
      "wearing a silk blouse tucked into a pencil skirt, standing at a glass desk, morning energy, sharp",
      "wearing a structured dress with heels, entering a meeting room, laptop under arm, commanding",
      "wearing smart trousers and a cashmere sweater, leaning on a co-working desk, creative professional",
      "wearing a button-up and wide-leg pants, standing by floor-to-ceiling windows, city below, focused",
      "wearing a turtleneck and belted skirt, morning commute with coffee, subway or sidewalk, polished",
      "wearing a chic blazer dress, standing at a whiteboard, marker in hand, pitch energy, confident",
    ],
    male: [
      "wearing a fitted blazer and chinos, walking through an office, laptop bag on shoulder, sharp morning",
      "wearing a button-up and dark trousers, standing at a standing desk, coffee nearby, focused",
      "wearing a sweater over a collared shirt, sitting in a meeting room, pen in hand, attentive",
      "wearing smart casual — dark jeans, sport coat, — standing in a co-working space, creative energy",
      "wearing a crisp white shirt and tie, walking out of an elevator, morning, ready for the day",
      "wearing a fitted polo and chinos, standing at a glass wall, city view, casual corporate",
      "wearing a dark vest over a dress shirt, sleeves rolled, leaning on a desk, end-of-day loosened energy",
    ],
  },

  outfit_vintage: {
    female: [
      "wearing a 70s-inspired flared jumpsuit with platform shoes, standing at a vinyl store, retro groovy",
      "wearing a classic 50s fit-and-flare dress, polka dots, cat-eye sunglasses, old convertible, timeless",
      "wearing a 90s grunge look — plaid shirt, combat boots, ripped jeans — leaning on a brick wall, edgy",
      "wearing a vintage leather jacket and high-waisted mom jeans, walking through a flea market",
      "wearing a thrift-store floral blouse tucked into wide-leg corduroy, eclectic jewelry, one-of-a-kind",
      "wearing a retro tennis outfit — polo, pleated skirt, headband — walking off a court, nostalgic chic",
      "wearing a 60s mod mini dress with go-go boots, standing in a colorful pop-art setting, playful",
    ],
    male: [
      "wearing a vintage leather jacket and cuffed jeans, white tee, leaning on an old car, classic cool",
      "wearing a 70s-inspired wide-collar shirt and flared pants, walking through a record store, groovy",
      "wearing a 90s grunge flannel over a band tee, ripped jeans, combat boots, sitting on a stoop",
      "wearing a retro tracksuit in bold colors, standing at a basketball court, old-school vibes",
      "wearing a tweed blazer and turtleneck, corduroy pants, browsing a secondhand bookshop, intellectual",
      "wearing a classic Harrington jacket and dark jeans, walking on a quiet street, timeless British cool",
      "wearing a Hawaiian shirt and high-waisted shorts, standing at a tiki bar, retro summer energy",
    ],
  },

  // ═══════════════════════════════════════════════════════════════════
  // MOOD
  // ═══════════════════════════════════════════════════════════════════

  mood_cute: {
    female: [
      "wearing a pastel cardigan and skirt, slight head tilt, sparkle in eyes, playful peace sign",
      "wearing an oversized sweater, sleeves over hands, chin resting on fists, adorable soft smile",
      "wearing a fitted crop top, playing with hair, looking up at camera, bright natural light, sweet",
      "wearing a sundress, sitting on a window sill, knees up, arms hugging legs, warm cozy glow",
      "wearing a cute pajama set, lying in bed, phone above face, squishing cheeks together, endearing",
      "wearing a beret and striped top, tilting head, winking, cafe behind, Parisian cute energy",
      "wearing a knit top, gentle pout, soft focus background, warm tones, effortlessly adorable",
    ],
    male: [
      "wearing a soft crew neck sweater, slight shy smile, hand rubbing back of neck, warm light",
      "wearing a fitted tee, caught mid-laugh, eyes crinkling, genuine charm, natural lighting",
      "wearing a hoodie, hood half-up, peeking out, goofy but endearing expression, cozy room",
      "wearing a casual button-up, looking at camera with a warm half-smile, golden afternoon light",
      "wearing a knit sweater, chin resting on hand, sitting at a cafe, boyish charm, approachable",
      "wearing a beanie and jacket, scrunching nose, slight laugh, cold weather, cheeks pink",
      "wearing a plain tee, lying in grass, looking up at camera, soft eyes, simple and sweet",
    ],
  },

  mood_attention: {
    female: [
      "wearing a fitted tank top, lying on stomach in bed, chin on hands, pouty stare at camera, wanting attention",
      "wearing an oversized shirt, sitting on the couch, exaggerated bored face, phone in hand, dramatic",
      "wearing a crop hoodie, lying on the floor, feet kicking up behind, looking at camera, needy cute",
      "wearing a silk robe, leaning in a doorway, arms crossed, pouting, waiting for someone to notice",
      "wearing pjs, sitting on the bed, knees to chest, staring at the phone, lonely and dramatic energy",
      "wearing a cozy cardigan, chin on hand, elbow on table, big pleading eyes, soft warm light",
    ],
    male: [
      "wearing a hoodie, lying on the couch, staring at the ceiling, dramatically bored, arm dangling off",
      "wearing a plain tee, sitting on bed, looking at camera with puppy eyes, phone in hand, waiting",
      "wearing sweatpants, lying on stomach, chin propped on pillow, exaggerated sad face, playful",
      "wearing a flannel, leaning in a doorway, arms crossed, slight pout, seeking interaction",
      "wearing a tank, sprawled on the floor, staring at the phone, nothing happening, dramatic sigh energy",
      "wearing a soft sweater, sitting at a table, head tilted, big eyes, clearly wanting a reply",
    ],
  },

  mood_rainy: {
    female: [
      "wearing a cozy oversized sweater, sitting by a window, watching raindrops, contemplative, grey light",
      "wearing a long cardigan, wrapped in a blanket, tea in hand, foggy window, peaceful melancholy",
      "wearing a soft tee, lying on the couch, listening to rain, eyes closed, serene sadness",
      "wearing a turtleneck, sitting in a window seat, knees drawn up, rain streaking the glass",
      "wearing a hoodie, standing at a glass door, watching the downpour in the garden, pensive",
      "wearing pajamas, curled up with a book, rain hammering the roof, lost in thought, cozy grey",
    ],
    male: [
      "wearing a thick sweater, sitting by a window, coffee in hand, watching the rain, quiet mood",
      "wearing a hoodie, lying on the couch, rain on the windows, staring at nothing, introspective",
      "wearing a flannel, standing at an open window, feeling the damp air, contemplative expression",
      "wearing a dark shirt, sitting at a desk, rain visible outside, dim light, lost in thought",
      "wearing joggers and a tee, lying in bed, listening to the storm, hands behind head, peaceful",
      "wearing a knit sweater, standing on a covered balcony, watching puddles form, meditative calm",
    ],
  },

  mood_chaotic: {
    female: [
      "wearing a messy oversized tee, wild hair, room behind a disaster, manic grin, unhinged cute energy",
      "wearing a tank top, caught doing five things at once in the kitchen, flour and chaos, laughing",
      "wearing whatever was closest, clothes piled on the bed behind, makeup half-done, zero fucks given",
      "wearing a crop top and mismatched socks, dancing alone in the living room, headphones on, wild",
      "wearing a hoodie backwards, sitting on the kitchen counter, eating cereal at midnight, chaotic good",
      "wearing a bralette and sweatpants, weird selfie angle, tongue out, embracing the madness fully",
    ],
    male: [
      "wearing a wrinkled shirt, room is a disaster, eating pizza over the sink, manic energy, grinning",
      "wearing a tank top, attempting to cook something ambitious, kitchen chaos, things on fire, laughing",
      "wearing mismatched everything, caught mid-disaster, something spilled, hands up in surrender",
      "wearing a hoodie inside-out, gaming setup glowing behind, 3am energy, unhinged and thriving",
      "wearing boxers and one sock, standing in the kitchen at 4am, cereal box in hand, pure chaos",
      "wearing a backwards cap and wrinkled tee, doing something clearly ill-advised, big grin, YOLO energy",
    ],
  },

  mood_romantic: {
    female: [
      "wearing a silk slip dress, soft candlelight around, looking at camera with warmth, intimate and tender",
      "wearing a sheer blouse, roses on the table nearby, soft focus background, dreamy longing expression",
      "wearing a fitted knit top, lying in bed, fairy lights above, thinking of someone, gentle smile",
      "wearing a lace camisole, sitting at a window, sunset coming in, wine glass, romantic atmosphere",
      "wearing a cashmere wrap, sitting in a dim restaurant, candle flickering, eyes full of feeling",
      "wearing an off-shoulder sweater, standing in golden hour light, hand on chest, vulnerable beauty",
    ],
    male: [
      "wearing a dark button-up, sitting at a candlelit table, wine glass, intimate warm lighting, tender gaze",
      "wearing a fitted sweater, standing in golden hour light, looking at the horizon, soft romantic mood",
      "wearing a casual shirt, lying in bed, one arm stretched out, thinking of someone, warm tones",
      "wearing a linen top, walking on a quiet street at dusk, string lights above, romantic atmosphere",
      "wearing a dark tee, sitting in a window seat, sunset reflecting in eyes, pensive and loving",
      "wearing a henley, holding a single flower, leaning on a doorframe, gentle half-smile, devoted",
    ],
  },

  mood_cant_sleep: {
    female: [
      "wearing a sleep shirt, lying in bed, staring at the ceiling, blue-hour light, restless and awake",
      "wearing a tank top, sitting in the kitchen at 3am, tea brewing, dim light, can't switch off",
      "wearing pajamas, tossing and turning, sheets messy, alarm clock showing a late hour, frustrated",
      "wearing a hoodie, phone glow lighting face in the dark, scrolling, wide awake, midnight",
      "wearing a robe, standing at the window, city lights outside, everyone else asleep, lonely insomnia",
      "wearing an oversized tee, lying on the couch, blanket half off, staring at the ceiling, brain won't stop",
    ],
    male: [
      "wearing joggers, lying in bed, one arm behind head, staring at the ceiling, 2am, can't sleep",
      "wearing a hoodie, sitting at the kitchen counter, glass of water, dim light, insomnia hitting hard",
      "wearing a tee, phone glow on face in the dark, scrolling through nothing, wide awake, midnight",
      "wearing sweatpants, standing at the window, streetlights below, city quiet, restless thoughts",
      "wearing a tank, sitting on the floor, back against the bed, headphones on, music at 3am",
      "wearing an old shirt, lying on the couch, TV flickering, can't find anything to watch, drifting",
    ],
  },

  mood_bored: {
    female: [
      "wearing a casual tee, lying on the couch, head hanging off the edge, staring at nothing, dramatic boredom",
      "wearing pajamas, chin on table, drawing invisible circles with a finger, blank expression, blah",
      "wearing an oversized hoodie, lying on the floor, staring at the ceiling, arms spread, zero plans",
      "wearing a tank top, scrolling phone with dead eyes, sitting on the bed, waiting for something to happen",
      "wearing a cardigan, sitting on steps, elbow on knee, chin in hand, existential level bored",
      "wearing a crop top, lying in bed, throwing a ball at the ceiling and catching it, repeat, sigh",
    ],
    male: [
      "wearing a tee, lying on the couch, one leg over the backrest, staring at the ceiling, bored out of mind",
      "wearing a hoodie, sitting at a desk, spinning a pen, blank screen, nothing to do, brain off",
      "wearing joggers, lying on the floor, arms out like a starfish, dramatically unoccupied",
      "wearing a casual shirt, chin on table, staring at a window, waiting for literally anything to happen",
      "wearing sweatpants, sitting on the couch, remote in hand, flipping channels forever, finding nothing",
      "wearing a tank, bouncing a ball against the wall, catching it, bouncing it again, infinite loop of boredom",
    ],
  },

  mood_main_character: {
    female: [
      "wearing a tailored outfit, walking in slow motion on a city street, wind in hair, main character energy",
      "wearing a leather jacket, standing at a crosswalk, looking back over shoulder, dramatic backlight",
      "wearing a flowing dress, standing on a rooftop, city below, destiny written on her face, cinematic",
      "wearing sunglasses, striding through a crowd, everyone else blurred, movie soundtrack playing",
      "wearing a structured coat, walking down a grand staircase, golden light, protagonist entering the scene",
      "wearing an all-black outfit, leaning on a railing, wind catching fabric, dramatic sky behind, epic",
    ],
    male: [
      "wearing a dark coat, walking down a city street at golden hour, slow-motion energy, protagonist vibes",
      "wearing a fitted jacket, standing on a rooftop, wind in hair, city panorama, destiny",
      "wearing a button-up, walking through a crowd, everyone else out of focus, he's the center of the frame",
      "wearing sunglasses, leaning on a car, dramatic backlight, movie poster stance, effortless cool",
      "wearing a leather jacket, looking back over shoulder, walking away, mysterious and cinematic",
      "wearing a suit with no tie, striding down a corridor, dramatic lighting, mission energy",
    ],
  },

  mood_soft: {
    female: [
      "wearing a cream knit sweater, lying in clean sheets, golden hour light, peaceful half-smile",
      "wearing a soft linen dress, sitting by a window, light catching dust particles, serene stillness",
      "wearing a pastel cardigan, holding a mug of tea, eyes half-closed, wrapped in warmth, gentle",
      "wearing a silk camisole, sitting in bed, soft lamp, reading, tucked into pillows, quiet moment",
      "wearing a robe, standing in morning light, curtains blowing, tender expression, no rush",
      "wearing an off-shoulder sweater, lying on a rug, candles around, gazing softly at camera, intimate",
    ],
    male: [
      "wearing a soft knit sweater, sitting in a window seat, morning light, relaxed and gentle expression",
      "wearing a linen shirt, lying in bed, one arm behind head, peaceful morning, warm soft tones",
      "wearing a casual henley, sitting on a couch, book in lap, warm lamp, quiet contentment",
      "wearing a cardigan, standing by a window, holding a warm drink, watching the world, tender",
      "wearing a worn tee, lying on the grass, eyes half-closed, sunlight on face, simple peace",
      "wearing a soft hoodie, sitting cross-legged, petting a cat, gentle and present, warm light",
    ],
  },

  mood_low_energy: {
    female: [
      "wearing a rumpled hoodie, slumped on the couch, hood up, zero motivation, barely alive, relatable",
      "wearing a wrinkled tee, lying face-down on the bed, only phone visible, completely done",
      "wearing pajamas, dark circles, coffee not helping anymore, deadpan stare at the wall, running on empty",
      "wearing sweatpants, sitting on the floor, back against the wall, staring blankly, burnt out",
      "wearing an oversized sweater, wrapped in a blanket like a burrito, only eyes visible, conserving energy",
      "wearing a tank top, dragging through the apartment, heavy eyes, couch potato mode fully activated",
    ],
    male: [
      "wearing a wrinkled hoodie, slumped on the couch, one arm hanging off, staring at nothing, drained",
      "wearing joggers, lying face-down on the bed, hasn't moved in hours, just existing, barely",
      "wearing an old tee, sitting at a desk, head on crossed arms, screen still on, battery at zero",
      "wearing sweatpants, standing at the fridge, door open, staring inside, no energy to decide",
      "wearing a flannel, wrapped in a blanket on the couch, empty coffee cups around, running on fumes",
      "wearing a tank, sitting on the floor, back against the bed, headphones on, eyes closed, just done",
    ],
  },

  mood_silly: {
    female: [
      "wearing a goofy oversized tee, crossing eyes, making the dumbest face possible, cracking herself up",
      "wearing a crop top, attempting a weird dance move, frozen mid-move, tongue out, hilarious",
      "wearing pajamas, trying on silly hats, mirror selfie, duck face, zero dignity, pure fun",
      "wearing a hoodie, making exaggerated model poses in the living room, nobody watching, free",
      "wearing a casual outfit, balancing something on head, trying not to laugh, failing spectacularly",
      "wearing mismatched clothes on purpose, striking a ridiculous pose, hands on hips, mock-serious",
    ],
    male: [
      "wearing a backwards cap and goofy tee, crossing eyes, tongue out, refusing to be serious, laughing",
      "wearing a hoodie, doing an obviously terrible dance, caught mid-move, zero coordination, happy",
      "wearing a bathrobe like a king's cape, posing dramatically in a mirror, mock-regal energy, cracking up",
      "wearing a casual tee, balancing random objects on head, trying so hard not to move, shaking with laughter",
      "wearing joggers, making the worst selfie faces possible, triple-chin attempt, no shame, pure joy",
      "wearing a flannel, pretending to be a statue, someone almost caught him, frozen, trying not to laugh",
    ],
  },

  mood_lonely: {
    female: [
      "wearing a cozy sweater, sitting alone in a dim room, evening light, staring at the empty space beside her",
      "wearing a robe, looking out a window at night, city below, missing someone, aching quiet",
      "wearing pajamas, lying in bed, one side empty, scrolling through old photos, soft sad light",
      "wearing a hoodie, sitting alone in a cafe, everyone around her paired up, looking at her phone, pensive",
      "wearing an oversized shirt, standing in the kitchen at night, one plate on the counter, dim light",
      "wearing a tank top, hugging a pillow on the couch, TV flickering, no one to talk to, vulnerable",
    ],
    male: [
      "wearing a hoodie, sitting alone at a bar, one drink, staring at it, empty stool beside him, quiet ache",
      "wearing a dark sweater, looking out a window at the city at night, everyone else asleep, alone with thoughts",
      "wearing joggers, lying in bed, staring at the ceiling, empty apartment, phone on the nightstand, silent",
      "wearing a flannel, sitting on a park bench alone, autumn evening, everyone walking past in pairs",
      "wearing a tee, cooking for one in a dim kitchen, single plate, quiet music playing, melancholic routine",
      "wearing a jacket, walking alone on a quiet night street, hands in pockets, looking at the ground",
    ],
  },

  mood_hot: {
    female: [
      "wearing a fitted outfit, checking herself in a mirror, liking what she sees, confident smirk, warm light",
      "wearing a low-cut top, intense eye contact, slight lip bite, dramatic warm lighting, magnetic",
      "wearing a body-hugging dress, hand on hip, looking over shoulder, knowing exactly the effect, bold",
      "wearing a crop top and leather pants, standing in a moody-lit room, jawline catch, fire energy",
      "wearing a silk camisole, sitting on a bed, bedroom eyes, minimal effort maximum impact, stunning",
      "wearing a blazer with nothing underneath, arms crossed, direct gaze, zero hesitation, powerful",
    ],
    male: [
      "wearing a fitted dark shirt, slight smirk, jaw sharp, moody lighting, radiating quiet confidence",
      "wearing a henley with sleeves pushed up, forearms showing, leaning on a doorframe, easy heat",
      "wearing a snug tee, running hand through hair, caught in warm light, effortlessly attractive",
      "wearing a dark blazer open over bare chest, sitting in a chair, intense gaze, bold and magnetic",
      "wearing a fitted tank, mirror reflection, checking himself out, liking the view, subtle flex",
      "wearing a button-up, top few undone, standing at a window, golden light on jaw, devastating",
    ],
  },

  mood_melancholy: {
    female: [
      "wearing a soft sweater, looking out a rain-streaked window, grey and blue tones, beautiful sadness",
      "wearing a cardigan, sitting alone on a bench, autumn leaves falling, faraway look, overcast",
      "wearing a long dress, walking alone on an empty beach, grey sky, pensive and withdrawn",
      "wearing a turtleneck, lying on a couch, staring at nothing, old music playing, bittersweet",
      "wearing a cozy robe, sitting in dim light, old photos scattered nearby, memories and longing",
      "wearing a simple top, sitting on steps, elbows on knees, chin in hand, watching the world go by",
    ],
    male: [
      "wearing a dark sweater, looking out a window, rain running down the glass, contemplative and still",
      "wearing a jacket, walking alone through autumn, fallen leaves, overcast sky, hands in pockets",
      "wearing a flannel, sitting on a park bench, late afternoon, staring at the ground, lost in thought",
      "wearing a henley, lying on the couch, one arm over eyes, dim light, pensive sadness",
      "wearing a dark shirt, sitting at a table, half-empty glass, warm-cool tones, old photos nearby",
      "wearing a coat, standing on a bridge at dusk, river below, city quiet, beautiful melancholy profile",
    ],
  },

  // ═══════════════════════════════════════════════════════════════════
  // SPICY
  // ═══════════════════════════════════════════════════════════════════

  spicy_before_bed: {
    female: [
      "wearing a lace-trimmed nightgown, sitting on the bed edge, brushing hair, soft lamp, bedtime ritual",
      "wearing a silk sleep set, standing by the bed, turning down the sheets, candles lit, intimate",
      "wearing a sheer camisole and shorts, brushing teeth in the bathroom mirror, lingerie visible, end of day",
      "wearing a satin robe loosely tied, walking toward the bed, warm golden lamp light, ready to turn in",
      "wearing a lace bralette and sleep shorts, doing skincare at the vanity, bedtime routine, soft light",
      "wearing a silk sleep shirt half-buttoned, sitting on the bed, putting phone on charger, sleepy and sensual",
    ],
    male: [
      "wearing unbuttoned pajama pants, shirtless, pulling back the sheets, warm lamp light, bedtime",
      "wearing a loose robe, standing in the bathroom, brushing teeth, mirror reflection, end of day casual",
      "wearing low-rise joggers, shirtless, stretching before bed, back muscles visible, golden lamp light",
      "wearing boxers, sitting on the bed edge, setting an alarm, sleepy, warm bedroom light, intimate",
      "wearing a thin tee and boxers, turning off the lights, silhouette in the bedroom doorway, goodnight",
      "wearing dark briefs, standing beside the bed, towel over shoulder, just finished evening routine, relaxed",
    ],
  },

  spicy_in_bed: {
    female: [
      "wearing black lace lingerie, lying on silk sheets, propped on one elbow, dim warm light, sultry gaze",
      "wearing a sheer silk slip, sitting on the edge of the bed, looking over shoulder, intimate lighting",
      "wearing a satin bralette and matching bottoms, sheets tangled around legs, lying on back, dreamy",
      "wearing just an oversized shirt falling off one shoulder, lying in bed, sheets around waist, morning",
      "wearing a lace bodysuit, kneeling on the bed, hair falling forward, candlelight, seductive",
      "wearing a silk robe open over lingerie, sitting against the headboard, one knee drawn up, confident",
      "wearing a camisole and shorts, lying face-down, chin on hands, looking at camera, pillows around",
    ],
    male: [
      "shirtless in bed, sheets low around waist, one arm behind head, looking at camera, intense gaze",
      "wearing only boxers, lying in bed, morning light across torso, relaxed but masculine",
      "shirtless, sitting against headboard, sheets rumpled around waist, coffee mug, confident morning",
      "wearing unbuttoned pj pants, standing beside the bed, stretching, back muscles visible, golden light",
      "shirtless, lying on stomach, looking to the side, sheets at hips, warm dim bedroom lighting",
      "wearing grey briefs, standing by a window, silhouette, moody morning light, physique outlined",
      "shirtless, sitting on the bed edge, elbows on knees, head slightly down, intense and vulnerable",
    ],
  },

  spicy_soft: {
    female: [
      "wearing a sheer lace top, warm candlelight, lying on soft sheets, dreamy and ethereal, tasteful",
      "wearing an oversized shirt slipping off one shoulder, morning light streaming in, gentle tease",
      "wearing a delicate silk slip, lying on a bed, flower petals scattered, soft romantic glow",
      "wearing a barely-there camisole, sitting in a window seat, backlit, silhouette more suggested than shown",
      "wearing a lace robe loosely tied, standing by curtains, warm breeze blowing, intimate and gentle",
      "wearing a silk sleep set, lying on stomach, chin on arms, soft lamp light, quiet sensuality",
    ],
    male: [
      "wearing an open linen shirt, sitting in bed, morning light, chest barely visible, gentle warmth",
      "shirtless, lying in soft sheets, one arm behind head, golden morning glow, peaceful and intimate",
      "wearing unbuttoned pj top, standing by a window, soft curtain light, relaxed and tender",
      "wearing a thin robe slightly open, sitting at a table, coffee steam, morning, understated heat",
      "shirtless, lying on stomach, back in warm light, face turned to camera, soft and vulnerable",
      "wearing low joggers, shirtless, leaning in a doorway, soft golden hour light, gentle confidence",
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
    ],
    male: [
      "towel around waist, shirtless, water drops on chest and shoulders, standing in steamy bathroom",
      "just out of shower, towel low on hips, running hand through wet hair, mirror reflection, confident",
      "shirtless, towel around neck, standing at bathroom sink, wiping mirror, fresh and clean, relaxed",
      "wearing just a towel, leaning on bathroom doorframe, one hand drying hair, steam behind, casual",
      "towel at waist, both hands on the sink counter, looking in mirror, water dripping from chin",
      "fresh out of shower, drying chest with a towel, bathroom door open, bedroom light behind, warm",
      "towel around shoulders, shirtless, standing in steam, eyes closed, water on face, zen",
    ],
  },

  spicy_towel: {
    female: [
      "wrapped in a white towel, wet hair dripping on shoulders, bathroom doorway, warm light, just showered",
      "towel loosely held at chest, standing in a steamy room, water drops on skin, looking at mirror",
      "sitting on bed edge in just a towel, drying hair with another towel, legs visible, casual intimate",
      "towel turban on head, bare shoulders and collarbones, sitting at vanity, post-bath skincare glow",
      "walking from bathroom in a towel, hallway light behind, caught mid-stride, effortless",
      "towel barely wrapped, leaning on a doorframe, steam drifting behind, confident relaxed expression",
      "wrapped in a towel, lying on the bed, legs up, scrolling phone, fresh and clean, casual",
    ],
    male: [
      "towel around waist, shirtless, standing in the bedroom, running hand through damp hair, fresh",
      "towel low on hips, leaning on a bathroom counter, one hand on the mirror, water drops on torso",
      "sitting on bed in just a towel, drying off, warm lamp light, post-shower casual, relaxed",
      "towel around neck, shirtless, walking from bathroom to bedroom, steam trailing behind",
      "towel wrapped at waist, standing at a window, morning light on wet skin, peaceful start",
      "towel barely hanging on, leaning in a doorway, arms crossed, confident after-shower stance",
      "wrapped in a towel, sitting on the floor, back against the wall, post-shower cooldown, intimate",
    ],
  },

  spicy_teasing: {
    female: [
      "wearing a revealing bodysuit, one hand on hip, moody dramatic lighting, bold confident gaze",
      "wearing lingerie with an open silk robe, leaning in a doorway, sultry expression, backlit",
      "wearing a lace bralette and high-waisted thong, standing by curtains, silhouette, mysterious",
      "wearing a sheer top and matching bottoms, sitting on a windowsill, city lights behind, daring",
      "wearing a mesh bodysuit, lying on dark sheets, one leg bent, moody tones, provocative",
      "wearing lingerie and heels, standing in front of a full-length mirror, hand on glass, power",
      "wearing a crop top barely covering, pulling at the hem, biting lip, intense eye contact, magnetic",
    ],
    male: [
      "shirtless in unbuttoned jeans, intense look into camera, dramatic single-source lighting",
      "wearing an open shirt showing chest, belt undone, confident masculine pose, moody background",
      "shirtless, low-rise pants, hands in pockets, strong jaw, raw confidence, dramatic light",
      "wearing just dark boxer briefs, standing by a window, silhouette, city lights, bold",
      "wearing an open leather jacket, no shirt, chain necklace, leaning on something, edgy",
      "wearing unbuttoned dark shirt, sitting in a chair, legs spread, elbows on knees, intense",
      "shirtless, hand pulling waistband slightly, looking directly at camera, bold and unapologetic",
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
    ],
    male: [
      "wearing fitted swim briefs, standing at pool edge, about to dive in, athletic build, sun on skin",
      "wearing low-rise board shorts only, emerging from pool, water running off shoulders, shaking hair",
      "wearing swim trunks, sitting on the pool edge, legs in water, leaning back on hands, relaxed",
      "wearing speedo briefs, mid-dive into the pool, athletic form, splash frozen, dynamic",
      "wearing board shorts, floating on his back in the pool, arms spread, eyes closed, peaceful",
      "wearing tight swim shorts, doing laps, mid-stroke, water splashing, athletic and focused",
      "wearing fitted swim shorts, leaning on a pool bar, drink in hand, resort setting, charming",
    ],
  },

  spicy_beach: {
    female: [
      "wearing a tiny string bikini, lying on stomach on sand, looking back over shoulder, sun-kissed skin",
      "wearing a barely-there bikini, walking out of the ocean, water dripping, hair slicked back, confident",
      "wearing a micro bikini and sunglasses, reclining on a beach lounger, one knee up, sultry look",
      "wearing a thong bikini, standing at the water's edge, hip cocked, waves hitting ankles, golden light",
      "wearing a sheer beach coverup open over a bikini, wind blowing it back, walking on sand, effortless",
      "wearing a wet one-piece with high cut, just emerged from the water, wringing out hair, radiant",
      "wearing a bikini, lying on a surfboard in shallow water, head propped on hand, playful",
    ],
    male: [
      "wearing board shorts only, shirtless, walking out of the surf, water running off torso, athletic build",
      "wearing brief swim trunks, sitting on a rock, one knee up, looking out at the ocean, muscular back",
      "wearing low-rise swim shorts, lying on a towel, hands behind head, abs visible, relaxed in sun",
      "wearing just swim trunks, standing at water's edge, stretching arms overhead, physique on display",
      "wearing board shorts, leaning against a lifeguard tower, arms crossed, confident stance, tanned",
      "wearing wet swim shorts, running a hand through wet hair, ocean behind, water drops on skin",
      "wearing board shorts low on hips, carrying a surfboard, walking on beach, sunset silhouette",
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
    ],
  },

  spicy_eyes_only: {
    female: [
      "wearing delicate black lingerie, lying in dim bedroom light, looking directly at camera, intimate and bold",
      "wearing a sheer slip with nothing underneath, standing by a window, silhouette backlit, private moment",
      "wearing just an open silk robe, sitting on the bed, one knee up, candlelight, raw vulnerability",
      "wearing a lace set, lying across dark sheets, one arm above head, intense eye contact, just for you",
      "wearing barely-there lingerie, standing in a doorway, backlit silhouette, trusting and open, magnetic",
      "wearing a satin bralette, lying in tangled sheets, hair spread on pillow, direct gaze, nothing held back",
    ],
    male: [
      "shirtless, lying in bed, sheets barely covering, intense eye contact, dim warm light, vulnerable and bold",
      "wearing just dark briefs, standing by a window, silhouette against city lights, private and raw",
      "shirtless, sitting on the bed, forearms on knees, looking directly at camera, intimate and real",
      "wearing an open robe, sitting in a chair, one leg crossed, candlelight, exclusive private moment",
      "shirtless, lying on dark sheets, one arm stretched out, moody lighting, nothing held back",
      "wearing low-rise pants, no shirt, leaning against a wall, direct eye contact, trusting and exposed",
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
 * Pick an outfit+pose combo for a subcategory + gender.
 *
 * If `seed` is provided, the choice is deterministic for that seed string —
 * use this when multiple parallel workers (e.g. the 3 avatar variants) need
 * a stable, distinct pick. Without a seed the choice is `Math.random`, which
 * is fine for one-shot chat photos but will collide across parallel workers.
 *
 * Unknown subcategories fall through to a small generic FALLBACK pool —
 * call sites should pass a real id from PHOTO_MENU (see SELFIE_SCENES /
 * OUTFIT_SCENES keys); the fallback exists only to avoid a hard crash, not
 * as a real choice. In dev a warning is logged so the bug is loud.
 */
export function pickOutfit(
  subcategory: string,
  gender: string,
  seed?: string,
): string {
  const isFemale = gender === "female" || gender === "woman";
  const genderKey: Gender = isFemale ? "female" : "male";
  const pool = COMBOS[subcategory]?.[genderKey];
  if (!pool) {
    console.warn(
      `[outfit_pools] pickOutfit called with unknown subcategory "${subcategory}" — ` +
      `falling back to FALLBACK pool. Pass a real PHOTO_MENU subcategory id.`,
    );
  }
  const finalPool = pool ?? FALLBACK[genderKey];
  if (seed) {
    let h = 5381;
    for (let i = 0; i < seed.length; i++) h = ((h << 5) + h) ^ seed.charCodeAt(i);
    return finalPool[Math.abs(h) % finalPool.length];
  }
  return finalPool[Math.floor(Math.random() * finalPool.length)];
}
