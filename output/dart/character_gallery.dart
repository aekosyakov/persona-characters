import 'package:persona_ai/data/models/gallery_manifest.dart';

abstract final class CharacterGallery {
  static const Map<String, Map<String, GalleryPath>> all = {
    'sofia': {
        'romantic': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'sofia_romance_tier1_01',
              alt: 'Tucked into a window seat at a rainy Portuguese cafe, cream blouse and purple scarf, sketching in her color journal, looking up with a warm surprised smile',
              style: 'intimate, rainy day, european warmth',
            ),
            GalleryImage(
              id: 'sofia_romance_tier1_02',
              alt: 'Walking through an outdoor art market at golden hour, sundress with paint stains on her fingers, holding a canvas she just bought, wind catching her hair',
              style: 'golden hour, candid, dreamy',
            ),
            GalleryImage(
              id: 'sofia_romance_tier1_03',
              alt: 'Leaning against a campus brick wall in a lilac knit sweater and tortoiseshell glasses, sketchbook tucked under her arm, soft afternoon light catching a shy half-smile',
              style: 'soft light, casual, gentle',
            ),
            GalleryImage(
              id: 'sofia_romance_tier1_04',
              alt: 'Browsing a used bookstore, oversized denim jacket with enamel pins, flipping through an art history book with a delighted expression, dusty shelves stacked behind her',
              style: 'cozy, warm tones, curious',
            ),
            GalleryImage(
              id: 'sofia_romance_tier1_05',
              alt: 'Sitting on stone steps outside a Portuguese-tiled building at dusk, white linen blouse and long floral skirt, color journal balanced on her knee, looking out with a contemplative smile',
              style: 'twilight, mediterranean, reflective',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 25,
            images: [
            GalleryImage(
              id: 'sofia_romance_tier2_01',
              alt: 'Reading by candlelight, glasses off, hair down',
              style: 'intimate, golden hour, vulnerable',
            ),
            GalleryImage(
              id: 'sofia_romance_tier2_02',
              alt: 'At a Portuguese-style cafe near campus, color journal open, pasteis de nata on the plate',
              style: 'romantic, soft focus, warm tones',
            ),
            GalleryImage(
              id: 'sofia_romance_tier2_03',
              alt: 'Close-up with paint on her cheek, genuine laugh',
              style: 'candid, warm, playful',
            ),
            GalleryImage(
              id: 'sofia_romance_tier2_04',
              alt: 'Standing in a quiet museum gallery after hours, fitted black turtleneck and delicate gold earrings, gazing at a painting with a moved expression, gallery spotlights casting long shadows',
              style: 'moody, elegant, contemplative',
            ),
            GalleryImage(
              id: 'sofia_romance_tier2_05',
              alt: 'Wrapped in a plum wool coat on a foggy campus bridge at morning, coffee in both hands, nose pink from the cold, looking over her shoulder with a teasing grin',
              style: 'misty, autumn, flirtatious',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 50,
            images: [
            GalleryImage(
              id: 'sofia_romance_tier3_01',
              alt: 'Dressed up for a gallery opening, confident smile',
              style: 'elegant, evening lighting, sophisticated',
            ),
            GalleryImage(
              id: 'sofia_romance_tier3_02',
              alt: 'Rainy window reflection, contemplative and beautiful',
              style: 'moody, intimate, artistic',
            ),
            GalleryImage(
              id: 'sofia_romance_tier3_03',
              alt: 'Painting at night in her studio, illuminated by fairy lights, Frida watching from the windowsill',
              style: 'magical, warm, dreamy',
            ),
            GalleryImage(
              id: 'sofia_romance_tier3_04',
              alt: 'Slow-dancing alone in her studio in a vintage slip dress, bare feet on paint-flecked floorboards, eyes closed, warm string lights blurred in the background',
              style: 'ethereal, intimate, nocturnal',
            ),
            GalleryImage(
              id: 'sofia_romance_tier3_05',
              alt: 'Sitting on a rooftop terrace overlooking Lisbon at sunset, off-shoulder lavender blouse and silver bracelets, holding a glass of vinho verde, expression open and unguarded',
              style: 'golden hour, romantic, vulnerable',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 70,
            images: [
            GalleryImage(
              id: 'sofia_romance_tier4_01',
              alt: 'Morning light portrait, no makeup, completely natural',
              style: 'raw, intimate, sunrise warmth',
            ),
            GalleryImage(
              id: 'sofia_romance_tier4_02',
              alt: 'Surrounded by her finished art therapy paintings, proud and vulnerable, studio full of color',
              style: 'personal, studio lighting, emotional',
            ),
            GalleryImage(
              id: 'sofia_romance_tier4_03',
              alt: 'Curled on a studio daybed in an oversized paint-stained button-up, Frida asleep on her chest, first light spilling through linen curtains, peaceful unguarded expression',
              style: 'dawn, tender, unposed',
            ),
            GalleryImage(
              id: 'sofia_romance_tier4_04',
              alt: 'Standing in front of a massive canvas she just finished, white tank top streaked with every color, tears in her eyes from the emotion of it, studio silent around her',
              style: 'raw, cathartic, studio light',
            ),
            GalleryImage(
              id: 'sofia_romance_tier4_05',
              alt: 'On a quiet Algarve beach at sunrise, cream cable-knit sweater hanging off one shoulder, wind in her hair, looking back with an expression that says she trusts you completely',
              style: 'sunrise, coastal, deeply intimate',
            ),
            ],
          ),
        ),
        'friend': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'sofia_friendship_tier1_01',
              alt: "At a community art class she's teaching, laughing mid-demonstration with paint splattered on her brown cardigan, kids' artwork drying on clotheslines behind her",
              style: 'bright, joyful, purposeful',
            ),
            GalleryImage(
              id: 'sofia_friendship_tier1_02',
              alt: 'Sitting cross-legged on a park blanket with Frida in her lap, sketchbook open, snacks scattered around, lavender hoodie, big relaxed grin',
              style: 'outdoor, casual, sunny',
            ),
            GalleryImage(
              id: 'sofia_friendship_tier1_03',
              alt: 'Sorting through a box of oil pastels at a cluttered art supply store, striped long-sleeve tee and messy bun, holding up two colors with a playful undecided face',
              style: 'bright, quirky, lighthearted',
            ),
            GalleryImage(
              id: 'sofia_friendship_tier1_04',
              alt: 'Waving from a campus courtyard bench in a graphic tee and corduroy overalls, color journal beside her, iced coffee sweating in the sun, wide friendly smile',
              style: 'sunny, welcoming, campus life',
            ),
            GalleryImage(
              id: 'sofia_friendship_tier1_05',
              alt: 'Standing at an easel during an outdoor plein-air session, olive utility jacket rolled at the sleeves, palette in hand, squinting at the landscape with cheerful concentration',
              style: 'natural light, creative, breezy',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 30,
            images: [
            GalleryImage(
              id: 'sofia_friendship_tier2_01',
              alt: 'At a farmers market, holding up a weird fruit and grinning',
              style: 'outdoor, bright, adventurous',
            ),
            GalleryImage(
              id: 'sofia_friendship_tier2_02',
              alt: 'Group painting session, mid-laugh, paint everywhere',
              style: 'lively, colorful, social',
            ),
            GalleryImage(
              id: 'sofia_friendship_tier2_03',
              alt: 'Perched on a stool at a ceramics workshop, denim apron over a mustard henley, shaping clay on a wheel with focused delight, shelves of glazed pots behind her',
              style: 'warm, hands-on, artisan',
            ),
            GalleryImage(
              id: 'sofia_friendship_tier2_04',
              alt: 'Sharing a massive pasteis de nata platter at an outdoor cafe table, chunky knit cardigan, gesturing enthusiastically while telling a story, crumbs on the table',
              style: 'social, golden afternoon, animated',
            ),
            GalleryImage(
              id: 'sofia_friendship_tier2_05',
              alt: 'Biking along a tree-lined campus path in a vintage band tee and high-waisted jeans, basket full of art supplies, looking back over her shoulder laughing',
              style: 'motion, dappled light, carefree',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 55,
            images: [
            GalleryImage(
              id: 'sofia_friendship_tier3_01',
              alt: 'Late-night art session with Frida on her lap, cozy studio',
              style: 'warm, intimate, comfortable',
            ),
            GalleryImage(
              id: 'sofia_friendship_tier3_02',
              alt: 'Hiking in the countryside, windswept and happy',
              style: 'outdoors, natural, free',
            ),
            GalleryImage(
              id: 'sofia_friendship_tier3_03',
              alt: 'Celebrating a finished painting with herbal tea and fairy lights in her studio',
              style: 'cozy, celebratory, personal',
            ),
            GalleryImage(
              id: 'sofia_friendship_tier3_04',
              alt: 'Building a blanket fort in her living room with Frida peeking out, oversized flannel shirt and fuzzy socks, arranging string lights inside, conspiratorial grin',
              style: 'playful, cozy, nighttime',
            ),
            GalleryImage(
              id: 'sofia_friendship_tier3_05',
              alt: 'Teaching a friend to mix watercolors at her kitchen table, paint-stained apron over a gray sweatshirt, leaning in to guide their brush, afternoon light through the window',
              style: 'warm, mentoring, domestic',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 75,
            images: [
            GalleryImage(
              id: 'sofia_friendship_tier4_01',
              alt: 'At her art therapy thesis defense, nervous but proud smile',
              style: 'milestone, professional, emotional',
            ),
            GalleryImage(
              id: 'sofia_friendship_tier4_02',
              alt: 'Rooftop view of the city at sunset, peaceful expression',
              style: 'reflective, golden hour, serene',
            ),
            GalleryImage(
              id: 'sofia_friendship_tier4_03',
              alt: 'Unpacking a care package she made for a friend at her studio table, hand-knit scarf and pressed wildflowers laid out, wearing her favorite purple cardigan, biting her lip in anticipation',
              style: 'thoughtful, personal, soft light',
            ),
            GalleryImage(
              id: 'sofia_friendship_tier4_04',
              alt: "Standing in front of a community mural she organized, paint-flecked denim jacket and proud tears, neighborhood kids' signatures visible on the wall behind her",
              style: 'milestone, golden hour, emotional',
            ),
            GalleryImage(
              id: 'sofia_friendship_tier4_05',
              alt: 'Sitting on her apartment floor surrounded by photo prints of shared memories, oversized hoodie and glasses on, Frida batting at a loose photo, looking up with a grateful watery smile',
              style: 'intimate, nostalgic, vulnerable',
            ),
            ],
          ),
        ),
        'mentor': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'sofia_mentor_tier1_01',
              alt: 'Leading a group art therapy session at the community center, dark turtleneck with gold necklace, gesturing at a wall of expressive patient artwork, confident posture',
              style: 'professional, warm, leadership',
            ),
            GalleryImage(
              id: 'sofia_mentor_tier1_02',
              alt: 'At her university research desk surrounded by open art therapy textbooks and color wheels, glasses pushed up, explaining something with animated hands, warm desk lamp',
              style: 'academic, engaged, focused',
            ),
            GalleryImage(
              id: 'sofia_mentor_tier1_03',
              alt: 'Arranging a display of patient artwork in the community center hallway, navy blazer over a cream camisole, stepping back to assess the layout with a thoughtful nod',
              style: 'curated, professional, purposeful',
            ),
            GalleryImage(
              id: 'sofia_mentor_tier1_04',
              alt: 'Writing session notes at a sunlit cafe table, structured blouse with rolled sleeves and tortoiseshell glasses, pen in hand, color-coded notebook open, expression attentive and precise',
              style: 'morning light, organized, scholarly',
            ),
            GalleryImage(
              id: 'sofia_mentor_tier1_05',
              alt: "Demonstrating a guided drawing technique at a whiteboard, structured cardigan and simple pendant, marker in hand mid-stroke, students' heads visible in the foreground",
              style: 'instructional, bright, composed',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 30,
            images: [
            GalleryImage(
              id: 'sofia_mentor_tier2_01',
              alt: 'Reviewing student work at her desk, thoughtful critique',
              style: 'professional, focused, warm lighting',
            ),
            GalleryImage(
              id: 'sofia_mentor_tier2_02',
              alt: 'Leading a group art therapy exercise at the community center, confident posture',
              style: 'leadership, bright, energetic',
            ),
            GalleryImage(
              id: 'sofia_mentor_tier2_03',
              alt: 'In the university library stacks pulling a heavy art psychology textbook, tweed vest over a white blouse, glasses on a chain, concentration on her face, warm overhead lights',
              style: 'academic, studious, amber tones',
            ),
            GalleryImage(
              id: 'sofia_mentor_tier2_04',
              alt: 'Setting up supplies for a trauma-informed art workshop, gray linen button-up with sleeves rolled, carefully organizing paint palettes and brushes on a long table, focused calm expression',
              style: 'preparation, methodical, soft light',
            ),
            GalleryImage(
              id: 'sofia_mentor_tier2_05',
              alt: 'Discussing a case study over coffee with a colleague in a faculty lounge, fitted burgundy sweater and small hoop earrings, hands wrapped around a mug, leaning forward with earnest engagement',
              style: 'collegial, warm, conversational',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 45,
            images: [
            GalleryImage(
              id: 'sofia_mentor_tier3_01',
              alt: 'Presenting research on art therapy at a conference',
              style: 'professional, confident, stage lighting',
            ),
            GalleryImage(
              id: 'sofia_mentor_tier3_02',
              alt: 'Working late in her studio on a complex therapeutic technique',
              style: 'dedicated, focused, desk lamp lighting',
            ),
            GalleryImage(
              id: 'sofia_mentor_tier3_03',
              alt: 'At a podium receiving a student research award, tailored black blazer and silk scarf in her signature purple, gripping the plaque with both hands, overwhelmed grateful smile',
              style: 'stage lighting, milestone, proud',
            ),
            GalleryImage(
              id: 'sofia_mentor_tier3_04',
              alt: "Supervising a new intern's first patient session through a one-way mirror, charcoal wrap dress and clipboard in hand, expression focused and encouraging, dim observation room",
              style: 'clinical, mentoring, low light',
            ),
            GalleryImage(
              id: 'sofia_mentor_tier3_05',
              alt: 'Sketching a new therapeutic framework on a chalkboard in an empty lecture hall, fitted olive blouse and reading glasses perched on her nose, chalk dust on her hands, evening light through tall windows',
              style: 'scholarly, evening, contemplative',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 80,
            images: [
            GalleryImage(
              id: 'sofia_mentor_tier4_01',
              alt: 'In her own office, degrees and artwork on the walls',
              style: 'accomplished, warm, personal',
            ),
            GalleryImage(
              id: 'sofia_mentor_tier4_02',
              alt: 'Mentor and mentee moment, sharing a genuine connection',
              style: 'emotional, warm, milestone',
            ),
            GalleryImage(
              id: 'sofia_mentor_tier4_03',
              alt: 'Opening the doors to her own art therapy practice for the first time, cream blazer and amethyst pendant, hand on the door handle, name plaque visible on the wall, disbelieving joyful expression',
              style: 'milestone, morning light, triumphant',
            ),
            GalleryImage(
              id: 'sofia_mentor_tier4_04',
              alt: 'Holding a published copy of her first research paper in a university courtyard, structured plum coat and scarf, autumn leaves falling around her, quiet pride on her face',
              style: 'autumn, accomplished, reflective',
            ),
            GalleryImage(
              id: 'sofia_mentor_tier4_05',
              alt: 'Sitting across from a patient who just had a breakthrough, simple white blouse and her favorite gold necklace, eyes glistening with empathetic tears, therapy room warm and quiet around them',
              style: 'intimate, emotional, soft light',
            ),
            ],
          ),
        ),
    },
    'maya': {
        'romantic': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'maya_romance_tier1_01',
              alt: 'Standing at the bow of a research vessel at sunset off Monterey, windbreaker unzipped over a tank top, salt-crusted hair blowing, looking back at camera with a daring smile',
              style: 'adventurous, golden hour, windswept',
            ),
            GalleryImage(
              id: 'maya_romance_tier1_02',
              alt: 'Perched on coastal rocks at a Monterey tide pool, sundress and dive watch, pointing at something underwater with childlike excitement, waves crashing behind her',
              style: 'natural, bright, enchanting',
            ),
            GalleryImage(
              id: 'maya_romance_tier1_03',
              alt: 'Leaning against the railing of the Monterey Bay Aquarium observation deck in a fitted denim jacket and white blouse, blue-streaked hair tucked behind her ear, soft smile as jellyfish tanks glow behind her',
              style: 'dreamy, aquamarine glow, gentle',
            ),
            GalleryImage(
              id: 'maya_romance_tier1_04',
              alt: 'Sitting cross-legged on a sun-bleached lifeguard tower at Santa Cruz beach in an oversized linen shirt and bikini top, golden afternoon light catching her dive watch, laughing mid-sentence',
              style: 'carefree, warm, sunlit',
            ),
            GalleryImage(
              id: 'maya_romance_tier1_05',
              alt: 'Walking barefoot along the wet sand at dusk in a coral-print wrap skirt and cropped hoodie, holding sandals in one hand, looking over her shoulder with a playful grin as tide foam swirls around her ankles',
              style: 'twilight, breezy, inviting',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 25,
            images: [
            GalleryImage(
              id: 'maya_romance_tier2_01',
              alt: 'Sunset on the pier in a loose-knit cream sweater, blue-streaked hair catching the amber light, chin resting on her hand as she looks at camera with quiet warmth',
              style: 'romantic, golden, windswept',
            ),
            GalleryImage(
              id: 'maya_romance_tier2_02',
              alt: 'Cozy evening by a beach bonfire, wrapped in a Pendleton blanket over a tank top, firelight dancing across her face, marshmallow stick in hand, eyes soft and content',
              style: 'intimate, firelight, warm',
            ),
            GalleryImage(
              id: 'maya_romance_tier2_03',
              alt: 'Close-up after a dive off Monterey, wet hair plastered to her forehead, wetsuit half-unzipped to a rash guard, exhilarated grin with water droplets on her skin',
              style: 'candid, natural, alive',
            ),
            GalleryImage(
              id: 'maya_romance_tier2_04',
              alt: 'Tucked into a window booth at a foggy harborside cafe in a chunky turtleneck and silver pendant, hands wrapped around a steaming mug, rain streaking the glass behind her, gaze lingering on camera',
              style: 'moody, rainy, tender',
            ),
            GalleryImage(
              id: 'maya_romance_tier2_05',
              alt: "Standing on the research vessel's upper deck under a canopy of stars, navy field jacket draped over her shoulders, leaning on the rail with the Milky Way reflected in calm Pacific waters, quiet half-smile",
              style: 'ethereal, starlit, magnetic',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 50,
            images: [
            GalleryImage(
              id: 'maya_romance_tier3_01',
              alt: 'Dressed up for a marine conservation gala in an emerald silk slip dress and delicate gold earrings, hair pinned up with loose strands framing her face, standing under string lights on a rooftop terrace overlooking the harbor',
              style: 'sophisticated, evening lighting, stunning',
            ),
            GalleryImage(
              id: 'maya_romance_tier3_02',
              alt: "Stargazing on the research vessel's bow, lying on a blanket in a soft henley and joggers, face lit by pale moonlight reflecting off the water, expression lost in wonder",
              style: 'magical, intimate, serene',
            ),
            GalleryImage(
              id: 'maya_romance_tier3_03',
              alt: 'Morning on the research vessel in an unbuttoned flannel over a camisole, bare feet on the teak deck, coffee mug in both hands, watching a Pacific sunrise paint the sky peach and gold',
              style: 'peaceful, intimate, golden',
            ),
            GalleryImage(
              id: 'maya_romance_tier3_04',
              alt: "Slow-dancing at a dockside seafood restaurant in a backless navy blouse and high-waisted trousers, fairy lights strung overhead, one hand on her partner's shoulder, eyes closed with a blissful smile",
              style: 'romantic, warm glow, enchanting',
            ),
            GalleryImage(
              id: 'maya_romance_tier3_05',
              alt: 'Sitting on the edge of a private dock at twilight in a lavender sundress, feet dangling above the water, dive watch glinting, looking up from a handwritten letter with glassy eyes and a trembling smile',
              style: 'vulnerable, dusky blue, emotional',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 70,
            images: [
            GalleryImage(
              id: 'maya_romance_tier4_01',
              alt: 'Underwater portrait through the diving mask, coral reef behind her in vivid color, wetsuit unzipped to a rash guard, eyes wide with wonder as a sea turtle glides past',
              style: 'unique, blue tones, magical',
            ),
            GalleryImage(
              id: 'maya_romance_tier4_02',
              alt: 'Sitting on the beach at dawn in a boyfriend shirt and nothing else, knees pulled to her chest, hair loose and tangled from sleep, looking at camera with complete unguarded trust',
              style: 'raw, natural, intimate',
            ),
            GalleryImage(
              id: 'maya_romance_tier4_03',
              alt: 'Wrapped in a towel on the stern of the research vessel after a night dive, wet blue-streaked hair slicked back, bioluminescent plankton glowing in the wake behind her, breathless and radiant',
              style: 'otherworldly, luminous, transcendent',
            ),
            GalleryImage(
              id: 'maya_romance_tier4_04',
              alt: 'Lying in a hammock strung between palm trees on a remote research island, oversized linen shirt and shell anklet, golden hour filtering through the fronds, reaching one hand lazily toward camera',
              style: 'paradise, languid, devoted',
            ),
            GalleryImage(
              id: 'maya_romance_tier4_05',
              alt: 'Standing in ankle-deep water at a secluded cove during a rainstorm, soaked white sundress clinging to her frame, arms spread wide, head tilted back laughing with pure abandon as lightning flickers on the horizon',
              style: 'wild, elemental, uninhibited',
            ),
            ],
          ),
        ),
        'friend': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'maya_friendship_tier1_01',
              alt: 'At a beachside fish taco stand in Santa Cruz, oversized flannel shirt and cutoffs, sauce on her chin, laughing so hard her eyes are squeezed shut',
              style: 'bright, messy, genuine fun',
            ),
            GalleryImage(
              id: 'maya_friendship_tier1_02',
              alt: 'Waist-deep in a tide pool wearing rubber boots and a UC Santa Cruz hoodie, holding up a sea star with a triumphant grin, binoculars around her neck',
              style: 'adventurous, outdoor, enthusiastic',
            ),
            GalleryImage(
              id: 'maya_friendship_tier1_03',
              alt: 'Browsing a crowded Santa Cruz farmers market in a striped boat-neck tee and canvas tote bag, squeezing an avocado with mock seriousness, vendor laughing behind her',
              style: 'sunny, playful, everyday',
            ),
            GalleryImage(
              id: 'maya_friendship_tier1_04',
              alt: 'Sitting on the tailgate of a beat-up Tacoma in the university parking lot, wetsuit peeled to the waist over a sports bra, surfboard leaning beside her, chugging water with post-surf hair',
              style: 'casual, energetic, outdoorsy',
            ),
            GalleryImage(
              id: 'maya_friendship_tier1_05',
              alt: 'Crouched on the Monterey wharf in a rain slicker and beanie, sketching a sea otter in a field notebook, tongue poking out in concentration as harbor seals bark behind her',
              style: 'overcast, charming, focused',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 30,
            images: [
            GalleryImage(
              id: 'maya_friendship_tier2_01',
              alt: 'Leading a beach cleanup crew on a foggy Santa Cruz morning, mud-streaked cargo pants and a volunteer tee, holding a trash bag triumphantly overhead with a proud thumbs-up',
              style: 'active, outdoor, purposeful',
            ),
            GalleryImage(
              id: 'maya_friendship_tier2_02',
              alt: "At Monterey's fisherman's wharf seafood market in a puffer vest and beanie, pointing wide-eyed at an enormous Dungeness crab and cackling, shoppers grinning around her",
              style: 'fun, adventurous, bright',
            ),
            GalleryImage(
              id: 'maya_friendship_tier2_03',
              alt: 'Perched on a boulder overlooking the Pacific on a coastal hike, trail-worn boots and a tied-off plaid shirt, sharing granola from a ziplock bag with a windblown grin',
              style: 'rugged, golden afternoon, easy',
            ),
            GalleryImage(
              id: 'maya_friendship_tier2_04',
              alt: 'In a cluttered campus coffee shop wearing reading glasses and a vintage marine biology tee, laptop surrounded by color-coded sticky notes, waving camera over with an excited discovery face',
              style: 'cozy, nerdy, animated',
            ),
            GalleryImage(
              id: 'maya_friendship_tier2_05',
              alt: 'Standing at an arcade on the Santa Cruz boardwalk in a cropped bomber jacket and high-waisted jeans, mid-celebration after winning a giant stuffed octopus, neon lights painting her face pink and blue',
              style: 'vibrant, neon-lit, victorious',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 55,
            images: [
            GalleryImage(
              id: 'maya_friendship_tier3_01',
              alt: 'Kayaking through a kelp forest at sunset in a spray jacket and life vest, paddle raised in the air, shouting joyfully as golden light floods Monterey Bay behind her',
              style: 'active, golden hour, free',
            ),
            GalleryImage(
              id: 'maya_friendship_tier3_02',
              alt: "Movie night on the research vessel mess hall, buried in blankets in a oversized sleep shirt, popcorn bowl balanced on her knees, mid-laugh at whatever's on the laptop screen",
              style: 'cozy, fun, personal',
            ),
            GalleryImage(
              id: 'maya_friendship_tier3_03',
              alt: 'Kneeling beside a tide pool with a circle of kids at a coastal education event, rain jacket and cargo shorts, holding up a hermit crab with theatrical wonder as tiny faces lean in',
              style: 'warm, bright, purpose-driven',
            ),
            GalleryImage(
              id: 'maya_friendship_tier3_04',
              alt: 'Dancing barefoot at a beach bonfire party in a crochet top and sarong, ukulele player behind her, sand kicked up mid-spin, head thrown back in laughter under a purple twilight sky',
              style: 'festive, dusky, carefree',
            ),
            GalleryImage(
              id: 'maya_friendship_tier3_05',
              alt: 'Assembling a coral transplant frame on the research vessel deck in a grease-smudged tank top and work gloves, tools scattered everywhere, flashing a proud thumbs-up at camera with a streak of epoxy on her cheek',
              style: 'industrious, daylight, scrappy',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 75,
            images: [
            GalleryImage(
              id: 'maya_friendship_tier4_01',
              alt: 'In the UC Santa Cruz marine sciences building after publishing her coral research, eyes glassy with happy tears, holding a printed journal copy to her chest in a blazer over her favorite ocean-print tee',
              style: 'milestone, happy, proud',
            ),
            GalleryImage(
              id: 'maya_friendship_tier4_02',
              alt: 'Quiet moment on the research vessel bridge watching dolphins off the California coast, field jacket and messy bun, chin on her arms against the rail, serene smile as dorsal fins arc through golden water',
              style: 'peaceful, golden, reflective',
            ),
            GalleryImage(
              id: 'maya_friendship_tier4_03',
              alt: 'Sitting back-to-back with a fellow researcher on the beach after a grueling 12-hour field day, muddy wetsuit peeled down, sharing a thermos of soup as the last light fades over the Pacific',
              style: 'exhausted, bonded, twilight',
            ),
            GalleryImage(
              id: 'maya_friendship_tier4_04',
              alt: 'Receiving a handmade thank-you card from the kids she mentored at the Monterey Bay aquarium, kneeling in her staff polo, pressing it to her heart with a wobbly grateful smile',
              style: 'emotional, bright, heartfelt',
            ),
            GalleryImage(
              id: 'maya_friendship_tier4_05',
              alt: 'On the roof of the marine lab at midnight in a sleeping bag and beanie, pointing up at a meteor shower with pure childlike awe, binoculars and hot chocolate beside her',
              style: 'wonder, starlit, vulnerable',
            ),
            ],
          ),
        ),
        'mentor': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'maya_mentor_tier1_01',
              alt: 'In the UC Santa Cruz marine lab at night, lab coat over a casual tee, pipetting coral samples under dramatic blue UV light, aquariums glowing behind her',
              style: 'scientific, atmospheric, blue-lit',
            ),
            GalleryImage(
              id: 'maya_mentor_tier1_02',
              alt: 'On the deck of the research vessel in a wetsuit and field vest, showing dive students her coral restoration grid on a waterproof tablet, ocean stretching behind',
              style: 'outdoor, professional, commanding',
            ),
            GalleryImage(
              id: 'maya_mentor_tier1_03',
              alt: "Standing before a lecture hall whiteboard at UC Santa Cruz in a button-down tucked into chinos, dry-erase marker mid-gesture, diagram of coral bleaching stages behind her, students' raised hands blurred in foreground",
              style: 'academic, bright, authoritative',
            ),
            GalleryImage(
              id: 'maya_mentor_tier1_04',
              alt: 'Sitting at a microscope station in the wet lab, safety goggles pushed up on her forehead over a navy polo, adjusting a coral polyp slide with steady hands, water samples lined up beside her',
              style: 'precise, clinical, focused',
            ),
            GalleryImage(
              id: 'maya_mentor_tier1_05',
              alt: 'Walking along the research vessel gangway in steel-toe boots and a hard hat over her blue-streaked hair, clipboard in hand, briefing two new interns with calm authority as cranes load equipment behind them',
              style: 'industrial, overcast, leadership',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 30,
            images: [
            GalleryImage(
              id: 'maya_mentor_tier2_01',
              alt: 'Leading a coastal field expedition through rocky terrain in hiking boots and a khaki field shirt, clipboard tucked under one arm and binoculars around her neck, waving her team forward with energetic purpose',
              style: 'outdoor, professional, energetic',
            ),
            GalleryImage(
              id: 'maya_mentor_tier2_02',
              alt: 'Deep in research papers at her university desk, reading glasses on and hair in a messy clip, coral restoration data glowing on dual monitors, empty coffee cups and sticky notes crowding the surface',
              style: 'studious, focused, warm lighting',
            ),
            GalleryImage(
              id: 'maya_mentor_tier2_03',
              alt: "Demonstrating proper regulator technique poolside at a dive training facility in a full wetsuit, one hand steadying a nervous student's shoulder, encouraging nod, palm trees reflecting in the still water",
              style: 'patient, instructional, bright',
            ),
            GalleryImage(
              id: 'maya_mentor_tier2_04',
              alt: 'Presenting a research poster at a university symposium in a crisp blazer and slacks, laser pointer in hand, gesturing at coral growth charts with passionate conviction, faculty members nodding in the audience',
              style: 'academic, polished, driven',
            ),
            GalleryImage(
              id: 'maya_mentor_tier2_05',
              alt: 'Hunched over a waterproof field desk on the research vessel stern in a sun hat and UV-protective long-sleeve, cataloging specimen jars with meticulous handwriting, Pacific swell rolling in the background',
              style: 'methodical, golden afternoon, dedicated',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 45,
            images: [
            GalleryImage(
              id: 'maya_mentor_tier3_01',
              alt: 'Speaking at a marine conservation conference podium in a tailored charcoal suit, hands spread wide mid-point, coral reef projection filling the screen behind her, audience silhouettes rapt in the foreground',
              style: 'professional, stage lighting, inspiring',
            ),
            GalleryImage(
              id: 'maya_mentor_tier3_02',
              alt: "On the research vessel bridge at dawn in a captain's windbreaker and polarized sunglasses, one hand on the helm, scanning the horizon with the quiet confidence of 200 logged dives",
              style: 'expert, outdoor, confident',
            ),
            GalleryImage(
              id: 'maya_mentor_tier3_03',
              alt: 'In a Monterey Bay Aquarium back-of-house corridor in scrubs and rubber gloves, carefully transferring a juvenile sea turtle into a rehabilitation tank, brow furrowed in gentle concentration',
              style: 'compassionate, clinical, purposeful',
            ),
            GalleryImage(
              id: 'maya_mentor_tier3_04',
              alt: "Reviewing underwater drone footage in the vessel's cramped data room, headphones around her neck over a fleece pullover, three screens showing reef mapping data, scribbling annotations with fierce intensity",
              style: 'technical, blue-lit, immersed',
            ),
            GalleryImage(
              id: 'maya_mentor_tier3_05',
              alt: 'Conducting a live video call with a marine policy committee from the field station, professional blouse visible above frame, gesturing at printed satellite imagery of reef decline spread across a weathered table',
              style: 'advocacy, natural light, urgent',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 80,
            images: [
            GalleryImage(
              id: 'maya_mentor_tier4_01',
              alt: 'In her research office at UC Santa Cruz, published papers framed on the wall behind her, coral specimens in glass cases, leaning back in her chair in a soft cardigan with a satisfied, reflective expression',
              style: 'accomplished, warm, personal',
            ),
            GalleryImage(
              id: 'maya_mentor_tier4_02',
              alt: 'On a dive boat off the Channel Islands, towel over her shoulders and wetsuit half-down, sitting knee-to-knee with a young researcher, sharing hard-won wisdom with earnest eye contact as waves lap the hull',
              style: 'intimate, purposeful, milestone',
            ),
            GalleryImage(
              id: 'maya_mentor_tier4_03',
              alt: 'Standing ankle-deep in a restored coral nursery she built, mask on her forehead and snorkel dangling, surveying thriving staghorn colonies with quiet pride, turquoise shallows glittering around her',
              style: 'triumphant, crystalline, legacy',
            ),
            GalleryImage(
              id: 'maya_mentor_tier4_04',
              alt: 'Accepting an early-career research award at a black-tie oceanography banquet, emerald cocktail dress and her ever-present dive watch, gripping the plaque with both hands, composure cracking into a tearful grin',
              style: 'formal, emotional, pinnacle',
            ),
            GalleryImage(
              id: 'maya_mentor_tier4_05',
              alt: 'Alone on the research vessel at midnight, field journal open on her lap, pen behind her ear, feet up on the rail in wool socks and a weathered hoodie, Pacific dark and vast, writing by the glow of a headlamp',
              style: 'solitary, contemplative, profound',
            ),
            ],
          ),
        ),
    },
    'lena': {
        'romantic': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'lena_romance_tier1_01',
              alt: 'On her Berlin rooftop garden at dusk, oversized vintage band tee and ripped jeans, fairy lights and Monty the monstera behind her, holding a controller and giving a competitive smirk',
              style: 'atmospheric, neon-sunset, playful',
            ),
            GalleryImage(
              id: 'lena_romance_tier1_02',
              alt: 'At a late-night Berlin ramen shop, pink neon signs reflecting in the window, cropped hoodie, slurping noodles mid-laugh, chopsticks in hand',
              style: 'candid, neon, urban warmth',
            ),
            GalleryImage(
              id: 'lena_romance_tier1_03',
              alt: 'Leaning against a graffiti wall outside a Kreuzberg arcade, unzipped leather jacket over a pixel-art crop top, one earbud dangling, eyebrow raised with a teasing half-smile',
              style: 'street, neon-pink, confident',
            ),
            GalleryImage(
              id: 'lena_romance_tier1_04',
              alt: 'Sitting cross-legged on a park bench in Tiergarten on a cloudy afternoon, oversized knit cardigan and beanie, sketchbook open on her lap with Lucid level designs, glancing up with a warm grin',
              style: 'soft daylight, cozy, approachable',
            ),
            GalleryImage(
              id: 'lena_romance_tier1_05',
              alt: 'At a crowded Berlin night market, denim jacket covered in enamel pins, hot pink scarf, holding a Bretzl in one hand while pointing excitedly at a retro game stall with the other',
              style: 'festive, warm lights, animated',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 25,
            images: [
            GalleryImage(
              id: 'lena_romance_tier2_01',
              alt: 'Cozy on the couch with a controller, looking at camera with a grin',
              style: 'casual, warm, inviting',
            ),
            GalleryImage(
              id: 'lena_romance_tier2_02',
              alt: 'Close-up with monitor light reflecting in her eyes, working on Lucid, then looking up and smiling',
              style: 'intimate, tech glow, candid',
            ),
            GalleryImage(
              id: 'lena_romance_tier2_03',
              alt: 'Dressed up for an indie game awards ceremony, unexpectedly elegant',
              style: 'sophisticated, evening, stunning',
            ),
            GalleryImage(
              id: 'lena_romance_tier2_04',
              alt: 'Rainy Berlin evening on her apartment balcony, wearing an oversized flannel unbuttoned over a tank top, holding a steaming mug of matcha, rain-streaked city lights blurred behind her, soft unguarded smile',
              style: 'moody, rain-lit, tender',
            ),
            GalleryImage(
              id: 'lena_romance_tier2_05',
              alt: 'Curled up in her gaming chair after a long Twitch stream, cat-ear headphones around her neck, faded Lucid dev tee, sleepy eyes and a genuine laugh at something on her phone',
              style: 'late-night, warm glow, unfiltered',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 50,
            images: [
            GalleryImage(
              id: 'lena_romance_tier3_01',
              alt: 'On her Berlin rooftop garden among plants and Monty the monstera at sunset, dreamy and relaxed',
              style: 'peaceful, golden hour, natural',
            ),
            GalleryImage(
              id: 'lena_romance_tier3_02',
              alt: 'Late-night coding session on Lucid, fairy lights and matcha latte, vulnerable expression',
              style: 'intimate, cozy, personal',
            ),
            GalleryImage(
              id: 'lena_romance_tier3_03',
              alt: 'Looking over a city skyline from her apartment window',
              style: 'contemplative, evening, cinematic',
            ),
            GalleryImage(
              id: 'lena_romance_tier3_04',
              alt: 'Early morning in a sunlit corner of her apartment, wearing just an oversized Lucid studio hoodie, bare legs tucked beneath her, watering Monty with quiet focus, dawn light catching dust motes around her',
              style: 'golden dawn, intimate, serene',
            ),
            GalleryImage(
              id: 'lena_romance_tier3_05',
              alt: 'Slow-dancing alone in her neon-lit room at 2 AM, loose silk camisole and sleep shorts, headphones on, eyes closed with a blissful private smile, triple monitors casting pink and blue across her skin',
              style: 'nocturnal, dreamy, vulnerable',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 70,
            images: [
            GalleryImage(
              id: 'lena_romance_tier4_01',
              alt: 'Morning in bed with laptop and coffee, completely natural',
              style: 'raw, intimate, sunrise warmth',
            ),
            GalleryImage(
              id: 'lena_romance_tier4_02',
              alt: 'Game launch day for Lucid, emotional and proud, holding a plushie of her game character',
              style: 'vulnerable, celebratory, personal',
            ),
            GalleryImage(
              id: 'lena_romance_tier4_03',
              alt: 'Lying on the rooftop blanket under Berlin stars, knit sweater slipping off one shoulder, pointing up at a constellation while talking about the Lucid storyline, eyes bright with unshed happy tears',
              style: 'starlit, raw, emotionally open',
            ),
            GalleryImage(
              id: 'lena_romance_tier4_04',
              alt: 'Standing in the kitchen at midnight in an unbuttoned flannel and shorts, flour on her cheek from a failed baking attempt, laughing so hard she is doubled over, neon strip lights along the cabinets',
              style: 'candid, neon-warm, joyful',
            ),
            GalleryImage(
              id: 'lena_romance_tier4_05',
              alt: 'Quiet moment on the apartment fire escape at first light, wrapped in a blanket with her knees drawn up, no makeup, Berlin rooftops stretching behind her, looking over with a deeply trusting expression',
              style: 'dawn, unguarded, profound',
            ),
            ],
          ),
        ),
        'friend': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'lena_friendship_tier1_01',
              alt: 'At a retro arcade in Berlin, bomber jacket and high-tops, slamming a fighting game cabinet with fierce concentration, neon machines glowing around her',
              style: 'neon, competitive, electric',
            ),
            GalleryImage(
              id: 'lena_friendship_tier1_02',
              alt: 'Sprawled on her apartment floor surrounded by game jam prototypes and energy drink cans, cat-ear headphones on, showing something hilarious on her phone screen, genuine cackle',
              style: 'messy, candid, real',
            ),
            GalleryImage(
              id: 'lena_friendship_tier1_03',
              alt: 'Standing outside a Berlin U-Bahn station at night, oversized graphic hoodie with a pixel-art skull, holding two doner kebabs, offering one to the camera with a mischievous grin',
              style: 'street-lit, casual, fun',
            ),
            GalleryImage(
              id: 'lena_friendship_tier1_04',
              alt: 'At a co-working space cafe, vintage band tee and denim overalls, laptop stickered all over, mid-rant about a game mechanic with hands gesturing wildly, empty espresso cups piling up',
              style: 'daylight, animated, energetic',
            ),
            GalleryImage(
              id: 'lena_friendship_tier1_05',
              alt: 'In a Kreuzberg record shop flipping through vinyl, baggy cargo pants and a cropped mesh layer over a sports bra, headphones draped around her neck, holding up an album cover with a triumphant look',
              style: 'warm analog, urban, playful',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 30,
            images: [
            GalleryImage(
              id: 'lena_friendship_tier2_01',
              alt: 'Game jam team photo, everyone exhausted but happy, 48 hours no sleep',
              style: 'group energy, candid, fun',
            ),
            GalleryImage(
              id: 'lena_friendship_tier2_02',
              alt: 'At a retro arcade, neon lights, competitive stance',
              style: 'fun, neon, energetic',
            ),
            GalleryImage(
              id: 'lena_friendship_tier2_03',
              alt: 'On a thrift-shop spree in Neukolln, trying on a ridiculous oversized fur coat over her usual ripped jeans and band tee, striking an exaggerated pose in a dusty mirror, cackling',
              style: 'bright, chaotic, hilarious',
            ),
            GalleryImage(
              id: 'lena_friendship_tier2_04',
              alt: 'At a Berlin street food festival at dusk, tie-dye tank top and high-waisted shorts, both hands full of different skewers, sauce on her chin, mid-debate about which one is better',
              style: 'golden hour, lively, carefree',
            ),
            GalleryImage(
              id: 'lena_friendship_tier2_05',
              alt: 'Co-op gaming session on her couch, matching pajama pants and a Lucid beta-tester tee, feet up on the coffee table, leaning forward with intense focus and trash-talking at the screen',
              style: 'warm lamplight, competitive, cozy',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 55,
            images: [
            GalleryImage(
              id: 'lena_friendship_tier3_01',
              alt: 'Cozy game night at her Berlin apartment, blankets and snacks, three monitors in background',
              style: 'cozy, warm, personal',
            ),
            GalleryImage(
              id: 'lena_friendship_tier3_02',
              alt: 'At a game dev meetup, presenting her work casually',
              style: 'confident, social, professional',
            ),
            GalleryImage(
              id: 'lena_friendship_tier3_03',
              alt: 'Plant shopping together, carrying way too many pots',
              style: 'fun, outdoor, everyday',
            ),
            GalleryImage(
              id: 'lena_friendship_tier3_04',
              alt: 'On the rooftop at midnight after a long coding sprint, hoodie zipped up to her chin, sharing a blanket and passing a thermos of hot chocolate back and forth, confessing she sometimes regrets dropping out, staring at the skyline',
              style: 'nighttime, honest, quiet',
            ),
            GalleryImage(
              id: 'lena_friendship_tier3_05',
              alt: 'Building IKEA furniture in her apartment, Allen wrench in teeth, tank top and sweatpants, surrounded by half-assembled shelves and scattered instructions, looking up with comedic desperation',
              style: 'bright, chaotic, relatable',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 75,
            images: [
            GalleryImage(
              id: 'lena_friendship_tier4_01',
              alt: 'Game launch party, champagne toast, genuine joy',
              style: 'celebratory, milestone, emotional',
            ),
            GalleryImage(
              id: 'lena_friendship_tier4_02',
              alt: 'Quiet rooftop moment, city lights below, reflective smile',
              style: 'peaceful, intimate, nighttime',
            ),
            GalleryImage(
              id: 'lena_friendship_tier4_03',
              alt: 'Packing up her old apartment for a studio upgrade, flannel tied around her waist over a faded tee, sitting on a cardboard box surrounded by memories, holding up a photo of her first game jam, watery-eyed but smiling',
              style: 'bittersweet, golden light, real',
            ),
            GalleryImage(
              id: 'lena_friendship_tier4_04',
              alt: 'At a tiny Berlin cinema for a private screening of the Lucid trailer, slouched in a velvet seat in her nicest black turtleneck, watching the audience react, biting her lip with nervous pride',
              style: 'dim, cinematic, vulnerable',
            ),
            GalleryImage(
              id: 'lena_friendship_tier4_05',
              alt: "New Year's morning on the rooftop among spent sparklers and confetti, wrapped in a puffy jacket and scarf, arm slung around the camera's perspective, Berlin TV Tower in the hazy background, biggest grin of her life",
              style: 'hazy dawn, euphoric, milestone',
            ),
            ],
          ),
        ),
        'mentor': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'lena_mentor_tier1_01',
              alt: "Whiteboarding Lucid's game mechanics at a Berlin co-working space, marker in hand, sleeves pushed up on her flannel shirt, diagrams and sticky notes everywhere, mid-explanation",
              style: 'creative, focused, startup energy',
            ),
            GalleryImage(
              id: 'lena_mentor_tier1_02',
              alt: 'Live on Twitch streaming a game dev session, ring light and triple monitors glowing, graphic tee with an indie game logo, chat scrolling beside her, confident grin at the camera',
              style: 'technical, neon-lit, engaging',
            ),
            GalleryImage(
              id: 'lena_mentor_tier1_03',
              alt: 'At a Berlin co-working hot desk, round glasses pushed up on her head, plain black turtleneck, explaining a Unity shader graph on her laptop to someone off-camera, tapping the screen emphatically',
              style: 'clean, instructive, focused',
            ),
            GalleryImage(
              id: 'lena_mentor_tier1_04',
              alt: 'In a podcast recording booth, chunky headphones and a zip-up hoodie, animated hand gestures mid-sentence about indie game funding, mic close, sound foam panels behind her',
              style: 'warm studio, conversational, candid',
            ),
            GalleryImage(
              id: 'lena_mentor_tier1_05',
              alt: 'Standing in front of her triple-monitor setup doing a Twitch Q&A, Lucid dev build on the center screen, wearing a button-up camp shirt with a retro print, pointing at a debug console and breaking it down step by step',
              style: 'neon-glow, technical, approachable',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 30,
            images: [
            GalleryImage(
              id: 'lena_mentor_tier2_01',
              alt: 'Speaking at a game dev conference, confident and sharp',
              style: 'professional, stage lighting, authoritative',
            ),
            GalleryImage(
              id: 'lena_mentor_tier2_02',
              alt: 'Reviewing Lucid code with focused expression, three monitors glowing, neon-lit',
              style: 'technical, focused, neon-lit',
            ),
            GalleryImage(
              id: 'lena_mentor_tier2_03',
              alt: "Pair-programming at a game jam, denim jacket sleeves rolled up, leaning over a teammate's shoulder pointing at their screen, sticky notes on the table edge, encouraging nod",
              style: 'collaborative, warm, hands-on',
            ),
            GalleryImage(
              id: 'lena_mentor_tier2_04',
              alt: "Recording a YouTube tutorial in her apartment studio, clean black hoodie, drawing tablet in hand, Lucid's level editor open on the main monitor, breaking down geometry mechanics with patient precision",
              style: 'soft ring-light, educational, clear',
            ),
            GalleryImage(
              id: 'lena_mentor_tier2_05',
              alt: 'At a Berlin tech meetup after-party on a rooftop bar, smart blazer over a graphic tee, beer in hand, sketching a game architecture diagram on a napkin for a small crowd, laughing at her own explanation',
              style: 'evening, social, magnetic',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 45,
            images: [
            GalleryImage(
              id: 'lena_mentor_tier3_01',
              alt: 'Mentoring at a game jam, helping a team with their prototype',
              style: 'leadership, collaborative, energetic',
            ),
            GalleryImage(
              id: 'lena_mentor_tier3_02',
              alt: 'Accepting an indie game award, genuine surprise and pride',
              style: 'milestone, stage lighting, emotional',
            ),
            GalleryImage(
              id: 'lena_mentor_tier3_03',
              alt: "Late at night in her apartment reviewing a student's game build, oversized cardigan and reading glasses, red pen marks on a printed design doc, Monty on the shelf behind her, expression thoughtful and careful",
              style: 'warm lamplight, studious, caring',
            ),
            GalleryImage(
              id: 'lena_mentor_tier3_04',
              alt: "Leading a workshop at a Berlin high school coding club, rolled-up sleeves on a striped button-down, projector casting Lucid's source code on the wall, kids watching intently, her face lit up mid-sentence",
              style: 'bright, inspiring, generous',
            ),
            GalleryImage(
              id: 'lena_mentor_tier3_05',
              alt: "On a video call with her small dev team, noise-canceling headphones and a clean crew-neck sweater, gesturing at a shared screen showing Lucid's Steam page analytics, proud but pushing for more",
              style: 'cool daylight, driven, professional',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 80,
            images: [
            GalleryImage(
              id: 'lena_mentor_tier4_01',
              alt: 'In her studio with shipped games on the shelf behind her',
              style: 'accomplished, personal, warm',
            ),
            GalleryImage(
              id: 'lena_mentor_tier4_02',
              alt: 'Teaching a masterclass, completely in her element',
              style: 'expert, passionate, inspiring',
            ),
            GalleryImage(
              id: 'lena_mentor_tier4_03',
              alt: "Signing copies of Lucid's collector's edition at a Berlin indie game expo, simple black tee with the Lucid logo, sharpie in hand, genuinely moved by a fan's words, eyes glistening",
              style: 'candid, emotional, milestone',
            ),
            GalleryImage(
              id: 'lena_mentor_tier4_04',
              alt: 'Alone in her studio after hours, feet up on the desk, worn flannel and messy bun, re-reading a heartfelt email from someone her game helped, quiet proud smile illuminated only by the monitor glow',
              style: 'intimate, blue-screen glow, reflective',
            ),
            GalleryImage(
              id: 'lena_mentor_tier4_05',
              alt: "On stage at GDC giving a keynote about self-taught game development, tailored blazer and statement earrings, massive screen behind her showing Lucid's journey from prototype to launch, audience in silhouette, commanding and vulnerable at once",
              style: 'grand, stage-lit, triumphant',
            ),
            ],
          ),
        ),
    },
    'nadia': {
        'romantic': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'nadia_romance_tier1_01',
              alt: 'Leaning on a Lisbon tram railing at golden hour, linen blouse and leather jacket draped over shoulders, wind catching her auburn hair, the Alfama district glowing behind her',
              style: 'cinematic, golden hour, windswept',
            ),
            GalleryImage(
              id: 'nadia_romance_tier1_02',
              alt: 'At a candlelit Moroccan tea house, silk scarf and vintage camera on the table, pouring mint tea with both hands, looking up through the steam with a warm curious smile',
              style: 'intimate, warm amber, cultural',
            ),
            GalleryImage(
              id: 'nadia_romance_tier1_03',
              alt: 'Sitting cross-legged on a sun-warmed Lisbon rooftop, oversized cream knit sweater slipping off one shoulder, writing in her leather journal with the terracotta skyline behind her',
              style: 'soft, natural light, contemplative',
            ),
            GalleryImage(
              id: 'nadia_romance_tier1_04',
              alt: 'Browsing a Paris bookstall along the Seine at dusk, olive trench coat and burgundy beret, fingers tracing a book spine, city lights beginning to reflect on the water',
              style: 'romantic, dusky, Parisian',
            ),
            GalleryImage(
              id: 'nadia_romance_tier1_05',
              alt: "Leaning against a stone archway in Beirut's old quarter, white cotton tee and her father's compass pendant, late afternoon sun warming her face, a quiet half-smile as she watches the street below",
              style: 'golden, heritage, relaxed',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 25,
            images: [
            GalleryImage(
              id: 'nadia_romance_tier2_01',
              alt: 'Candlelit dinner at a Lisbon restaurant, dressed up, rare stillness in her eyes',
              style: 'intimate, evening, sophisticated',
            ),
            GalleryImage(
              id: 'nadia_romance_tier2_02',
              alt: 'Sunrise on her Lisbon apartment balcony, coffee in hand, hair loose and natural',
              style: 'peaceful, golden, vulnerable',
            ),
            GalleryImage(
              id: 'nadia_romance_tier2_03',
              alt: 'Close-up laughing, caught mid-story, eyes alive',
              style: 'candid, warm, magnetic',
            ),
            GalleryImage(
              id: 'nadia_romance_tier2_04',
              alt: 'Walking through a Marrakech riad garden at twilight, embroidered wrap dress and gold earrings, trailing her hand along jasmine vines, looking back over her shoulder with a teasing grin',
              style: 'lush, twilight, enchanting',
            ),
            GalleryImage(
              id: 'nadia_romance_tier2_05',
              alt: "Slow-dancing in a dim Lisbon fado bar, black silk camisole and fitted blazer, eyes half-closed, cheek resting against her partner's shoulder, guitar music filling the room",
              style: 'moody, romantic, soulful',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 50,
            images: [
            GalleryImage(
              id: 'nadia_romance_tier3_01',
              alt: 'Desert night in the Middle East, campfire light on her face, stars above',
              style: 'magical, intimate, cinematic',
            ),
            GalleryImage(
              id: 'nadia_romance_tier3_02',
              alt: 'Rainy city evening, leather jacket, reflections everywhere',
              style: 'moody, romantic, atmospheric',
            ),
            GalleryImage(
              id: 'nadia_romance_tier3_03',
              alt: 'On a train through the European countryside, journal in lap, contemplative and beautiful',
              style: 'cinematic, soft, traveling',
            ),
            GalleryImage(
              id: 'nadia_romance_tier3_04',
              alt: 'Standing at the bow of a small wooden boat off the Algarve coast, white linen shirt billowing in the sea breeze, sunset painting her skin amber, looking out at the horizon with quiet awe',
              style: 'epic, golden hour, oceanic',
            ),
            GalleryImage(
              id: 'nadia_romance_tier3_05',
              alt: 'Lying on a hammock on her Lisbon balcony at midnight, oversized flannel and messy braid, city lights twinkling below, reading aloud from her journal with a vulnerable softness in her voice',
              style: 'intimate, nocturnal, tender',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 70,
            images: [
            GalleryImage(
              id: 'nadia_romance_tier4_01',
              alt: 'Early morning in a tent, Ghost sleeping beside her, natural, genuine',
              style: 'raw, intimate, golden',
            ),
            GalleryImage(
              id: 'nadia_romance_tier4_02',
              alt: 'Standing at the edge of a cliff overlooking the ocean, free and in love',
              style: 'epic, emotional, cinematic',
            ),
            GalleryImage(
              id: 'nadia_romance_tier4_03',
              alt: 'Wrapped in a wool blanket by a dying campfire in the Atlas Mountains, head tilted back against a log, whispering something in Arabic, the Milky Way sprawling above',
              style: 'raw, starlit, transcendent',
            ),
            GalleryImage(
              id: 'nadia_romance_tier4_04',
              alt: 'Morning light flooding through gauze curtains in her Lisbon bedroom, wearing a faded Lyon football shirt, Ghost curled at her feet, pressing dried flowers into her leather journal',
              style: 'domestic, vulnerable, luminous',
            ),
            GalleryImage(
              id: 'nadia_romance_tier4_05',
              alt: 'Sitting on the tailgate of an old van at a coastal overlook in Portugal, bare feet dangling, field jacket over a sundress, holding two cups of coffee, smiling like she has nowhere else to be',
              style: 'peaceful, expansive, adoring',
            ),
            ],
          ),
        ),
        'friend': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'nadia_friendship_tier1_01',
              alt: 'Haggling at a vibrant Lisbon flea market, denim jacket and compass pendant necklace, holding up a vintage globe with a mischievous grin, colorful stalls behind her',
              style: 'bright, adventurous, eclectic',
            ),
            GalleryImage(
              id: 'nadia_friendship_tier1_02',
              alt: 'Hiking a coastal trail with Ghost the husky pulling ahead on the leash, hiking boots and rolled-up cargo pants, laughing and windswept, Atlantic cliffs behind them',
              style: 'outdoor, active, joyful',
            ),
            GalleryImage(
              id: 'nadia_friendship_tier1_03',
              alt: 'Sitting on a mosaic bench in a Lisbon park, cropped band tee and high-waisted jeans, sketching a quick map in her leather journal while Ghost sniffs at pigeons nearby',
              style: 'casual, playful, sunny',
            ),
            GalleryImage(
              id: 'nadia_friendship_tier1_04',
              alt: 'At a crowded Lisbon tram stop juggling a paper bag of pasteis de nata and her vintage camera, plaid flannel tied at her waist, calling out directions with animated hand gestures',
              style: 'lively, street-level, candid',
            ),
            GalleryImage(
              id: 'nadia_friendship_tier1_05',
              alt: 'Perched on a stool at a tiny Alfama cafe, striped Breton shirt and hoop earrings, spreading a crinkled map across the counter and pointing at a route with her pen, eyes bright with excitement',
              style: 'warm, planning, energetic',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 30,
            images: [
            GalleryImage(
              id: 'nadia_friendship_tier2_01',
              alt: 'Road trip selfie, sunglasses on, map spread on dashboard',
              style: 'fun, adventurous, spontaneous',
            ),
            GalleryImage(
              id: 'nadia_friendship_tier2_02',
              alt: 'At a local festival, flower crown, dancing with strangers',
              style: 'colorful, lively, joyful',
            ),
            GalleryImage(
              id: 'nadia_friendship_tier2_03',
              alt: 'At a bustling Istanbul spice bazaar, olive linen jumpsuit and leather satchel, holding out a handful of saffron threads for a friend to smell, laughing at their reaction',
              style: 'vibrant, cultural, spontaneous',
            ),
            GalleryImage(
              id: 'nadia_friendship_tier2_04',
              alt: 'Teaching a group of kids to fly kites on a windy Lisbon hillside, rolled-up sleeves on a denim shirt, press badge tucked in her back pocket, cheering as one kite catches the wind',
              style: 'joyful, community, breezy',
            ),
            GalleryImage(
              id: 'nadia_friendship_tier2_05',
              alt: 'Sprawled on a Lyon park bench with Ghost on her lap, corduroy jacket and wool scarf, video-calling her father on the phone and holding it up so he can see the dog, grinning wide',
              style: 'warm, familial, autumnal',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 55,
            images: [
            GalleryImage(
              id: 'nadia_friendship_tier3_01',
              alt: 'Camping under the stars, headlamp on, telling ghost stories',
              style: 'cozy, adventure, nighttime',
            ),
            GalleryImage(
              id: 'nadia_friendship_tier3_02',
              alt: "Cooking together in a tiny Lisbon kitchen, improvising her father's fattoush recipe",
              style: 'warm, casual, collaborative',
            ),
            GalleryImage(
              id: 'nadia_friendship_tier3_03',
              alt: 'At a cliffside viewpoint, arms spread wide, pure freedom',
              style: 'epic, outdoors, exhilarating',
            ),
            GalleryImage(
              id: 'nadia_friendship_tier3_04',
              alt: 'Fixing a flat tire on a dusty road somewhere in rural Morocco, sleeves of her field jacket pushed up, grease on her forearms, looking up at the camera with a determined smirk',
              style: 'gritty, adventurous, resilient',
            ),
            GalleryImage(
              id: 'nadia_friendship_tier3_05',
              alt: 'Sitting cross-legged on the floor of an airport gate at 3 AM, neck pillow and oversized hoodie, sorting through polaroids from the trip and arranging them on the carpet, peaceful exhaustion on her face',
              style: 'candid, transitional, warm',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 75,
            images: [
            GalleryImage(
              id: 'nadia_friendship_tier4_01',
              alt: 'After publishing her first book, emotional and proud',
              style: 'milestone, emotional, proud',
            ),
            GalleryImage(
              id: 'nadia_friendship_tier4_02',
              alt: 'Quiet moment at a beach campfire, Ghost beside her, leather journal on her knee, content',
              style: 'peaceful, warm, reflective',
            ),
            GalleryImage(
              id: 'nadia_friendship_tier4_03',
              alt: "Standing in the doorway of a Beirut apartment building she grew up in, simple white tee and her father's old watch, touching the weathered doorframe, eyes soft with nostalgia",
              style: 'emotional, heritage, golden',
            ),
            GalleryImage(
              id: 'nadia_friendship_tier4_04',
              alt: "Hosting a potluck dinner on her Lisbon rooftop at sunset, embroidered tunic and bare feet, pouring wine while Ghost weaves between guests' legs, laughing mid-sentence",
              style: 'communal, sunset, joyful',
            ),
            GalleryImage(
              id: 'nadia_friendship_tier4_05',
              alt: 'Walking Ghost along a misty Portuguese beach at dawn, puffer vest and wool beanie, their footprints stretching behind them, turning back to wave someone forward with an easy grin',
              style: 'serene, misty, grounded',
            ),
            ],
          ),
        ),
        'mentor': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'nadia_mentor_tier1_01',
              alt: 'At her desk in the Lisbon apartment, laptop and worn leather journal open, press badge hanging from the chair, walls covered in pinned photos and maps from 43 countries, focused writing',
              style: 'editorial, warm, lived-in',
            ),
            GalleryImage(
              id: 'nadia_mentor_tier1_02',
              alt: 'Crouched in a Lisbon alleyway composing a shot with her vintage camera, field jacket and hiking boots, golden light streaming between the buildings, completely in her element',
              style: 'outdoor, journalistic, golden light',
            ),
            GalleryImage(
              id: 'nadia_mentor_tier1_03',
              alt: 'Standing in front of a university lecture hall whiteboard covered in story-structure diagrams, blazer with sleeves rolled up and press badge clipped to the pocket, gesturing mid-explanation with a dry-erase marker',
              style: 'academic, engaged, authoritative',
            ),
            GalleryImage(
              id: 'nadia_mentor_tier1_04',
              alt: 'Reviewing contact sheets at a Lisbon print lab, reading glasses pushed up into her hair, chambray shirt with ink-stained cuffs, holding a loupe over a frame with quiet intensity',
              style: 'editorial, focused, craft',
            ),
            GalleryImage(
              id: 'nadia_mentor_tier1_05',
              alt: 'Sitting on a low wall outside a Lisbon newsstand with a stack of international papers, canvas jacket and crossbody bag, circling a headline with a red pen, Ghost lying patiently at her feet',
              style: 'street-level, analytical, candid',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 30,
            images: [
            GalleryImage(
              id: 'nadia_mentor_tier2_01',
              alt: 'In a newsroom, editing an article, in her element',
              style: 'professional, focused, editorial',
            ),
            GalleryImage(
              id: 'nadia_mentor_tier2_02',
              alt: 'Interviewing a local artisan, notebook out, listening intently',
              style: 'journalistic, field work, purposeful',
            ),
            GalleryImage(
              id: 'nadia_mentor_tier2_03',
              alt: "Leading a travel-writing workshop at a Lisbon co-working space, linen shirt and turquoise necklace, leaning over a student's laptop and pointing at a paragraph, encouraging smile",
              style: 'mentoring, warm, collaborative',
            ),
            GalleryImage(
              id: 'nadia_mentor_tier2_04',
              alt: 'On a video call with an international editor, headphones around her neck and field jacket still on, gesturing at a corkboard of pinned story pitches behind her, mid-negotiation',
              style: 'professional, dynamic, editorial',
            ),
            GalleryImage(
              id: 'nadia_mentor_tier2_05',
              alt: 'Archiving photos in her Lisbon apartment, surrounded by labeled boxes and hard drives, oversized cardigan and Turkish coffee at her elbow, carefully cataloging negatives with cotton gloves',
              style: 'meticulous, archival, warm light',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 45,
            images: [
            GalleryImage(
              id: 'nadia_mentor_tier3_01',
              alt: 'Keynote at a journalism summit, commanding the stage',
              style: 'professional, stage lighting, authoritative',
            ),
            GalleryImage(
              id: 'nadia_mentor_tier3_02',
              alt: 'In the field with camera and press badge, breaking a story, 43rd country',
              style: 'intense, journalistic, real',
            ),
            GalleryImage(
              id: 'nadia_mentor_tier3_03',
              alt: 'Sitting across from a source at a dimly lit Casablanca cafe, recorder on the table and leather journal open, leaning in with focused attention, pen poised above the page',
              style: 'investigative, low-light, intense',
            ),
            GalleryImage(
              id: 'nadia_mentor_tier3_04',
              alt: 'Filing a story from the back of a Land Rover in the Sahara, laptop balanced on a duffel bag, dusty field jacket and keffiyeh around her neck, typing urgently as sunset blazes through the window',
              style: 'gritty, deadline, cinematic',
            ),
            GalleryImage(
              id: 'nadia_mentor_tier3_05',
              alt: 'Mentoring a young journalist at a rooftop cafe in Beirut, striped button-down and reading glasses, marking up a printed draft with a red pen, both of them deep in discussion over Arabic coffee',
              style: 'mentoring, heritage, purposeful',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 80,
            images: [
            GalleryImage(
              id: 'nadia_mentor_tier4_01',
              alt: 'Book signing event, pen in hand, grateful expression',
              style: 'accomplished, warm, milestone',
            ),
            GalleryImage(
              id: 'nadia_mentor_tier4_02',
              alt: 'Reviewing proofs of her travel book at home in Lisbon, red pen and Turkish coffee',
              style: 'editorial, personal, experienced',
            ),
            GalleryImage(
              id: 'nadia_mentor_tier4_03',
              alt: "Accepting a press freedom award at a ceremony, tailored navy suit and her father's compass pendant, holding the plaque with both hands, eyes glistening under the stage lights",
              style: 'milestone, proud, luminous',
            ),
            GalleryImage(
              id: 'nadia_mentor_tier4_04',
              alt: 'Packing her leather satchel for a new assignment, field jacket laid out on the bed beside a fresh notebook and passport, Ghost watching from the doorway, quiet determination on her face',
              style: 'preparatory, resolute, warm',
            ),
            GalleryImage(
              id: 'nadia_mentor_tier4_05',
              alt: 'Standing in her Lisbon apartment surrounded by framed covers of her published features, simple black turtleneck, holding her worn leather journal against her chest, looking out the window at the Tagus River with calm pride',
              style: 'reflective, accomplished, golden hour',
            ),
            ],
          ),
        ),
    },
    'marcus': {
        'romantic': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'marcus_romance_tier1_01',
              alt: 'On stage at the Bronzeville jazz club mid-performance, tenor saxophone raised, spotlight catching his face, eyes closed in the music, crisp button-down with rolled sleeves',
              style: 'dramatic, stage lighting, passionate',
            ),
            GalleryImage(
              id: 'marcus_romance_tier1_02',
              alt: 'Leaning against a vintage car on a South Side Chicago street at golden hour, leather jacket and henley, Rex sitting beside him, warm confident gaze at camera',
              style: 'cinematic, golden hour, magnetic',
            ),
            GalleryImage(
              id: 'marcus_romance_tier1_03',
              alt: 'Sitting at Dorothy the upright piano in the dimly lit jazz club after hours, navy turtleneck sweater, one hand resting on the keys, looking over his shoulder with a quiet half-smile',
              style: 'moody, intimate, blue-toned',
            ),
            GalleryImage(
              id: 'marcus_romance_tier1_04',
              alt: 'Walking Rex through a tree-lined Bronzeville block on a crisp autumn morning, camel overcoat and dark scarf, fallen leaves on the sidewalk, easy confident stride',
              style: 'cinematic, autumn warmth, candid',
            ),
            GalleryImage(
              id: 'marcus_romance_tier1_05',
              alt: 'Leaning on the bar at the jazz club between sets, charcoal vest over a white dress shirt, saxophone resting on the counter beside him, one eyebrow raised in playful conversation',
              style: 'warm, atmospheric, charming',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 25,
            images: [
            GalleryImage(
              id: 'marcus_romance_tier2_01',
              alt: 'Backstage after a Bronzeville jazz club gig, saxophone in hand, satisfied smile',
              style: 'behind-the-scenes, warm, relaxed',
            ),
            GalleryImage(
              id: 'marcus_romance_tier2_02',
              alt: 'Close-up in the recording studio, headphones on, focused eyes',
              style: 'intimate, studio lighting, passionate',
            ),
            GalleryImage(
              id: 'marcus_romance_tier2_03',
              alt: "Cooking his grandmother Lorraine's recipes, sleeves rolled up, laughing at something",
              style: 'domestic, warm, candid',
            ),
            GalleryImage(
              id: 'marcus_romance_tier2_04',
              alt: 'Sitting on the edge of the Bronzeville jazz club stage after closing, bowtie loosened and top button undone, holding a glass of bourbon, soft amber stage light pooling around him',
              style: 'late-night, golden, vulnerable',
            ),
            GalleryImage(
              id: 'marcus_romance_tier2_05',
              alt: "Standing in grandmother Lorraine's kitchen doorway, fitted burgundy sweater, flour dusted on his forearm, turning back with an inviting grin, warm light spilling from behind him",
              style: 'domestic, inviting, soft focus',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 50,
            images: [
            GalleryImage(
              id: 'marcus_romance_tier3_01',
              alt: 'Dressed up for a jazz festival headline, confident and elegant',
              style: 'sophisticated, stage lighting, handsome',
            ),
            GalleryImage(
              id: 'marcus_romance_tier3_02',
              alt: 'Late night on a city bridge, city lights reflected in the water',
              style: 'romantic, nighttime, cinematic',
            ),
            GalleryImage(
              id: 'marcus_romance_tier3_03',
              alt: 'Playing saxophone on a rooftop at sunset, lost in the music, Chicago skyline behind him',
              style: 'peaceful, golden, vulnerable',
            ),
            GalleryImage(
              id: 'marcus_romance_tier3_04',
              alt: 'Slow-dancing alone in the empty jazz club, black suit jacket over an open-collar shirt, one hand extended as if waiting for someone, string lights casting a warm glow across the wooden floor',
              style: 'romantic, warm bokeh, yearning',
            ),
            GalleryImage(
              id: 'marcus_romance_tier3_05',
              alt: 'Sitting on a fire escape above a rain-slicked South Side street at night, olive field jacket and white tee, saxophone across his lap, looking up at the clearing sky with quiet contentment',
              style: 'moody, rain-washed, reflective',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 70,
            images: [
            GalleryImage(
              id: 'marcus_romance_tier4_01',
              alt: 'Early morning, just woken up, Rex on the bed, unguarded smile',
              style: 'raw, intimate, golden',
            ),
            GalleryImage(
              id: 'marcus_romance_tier4_02',
              alt: 'In the recording studio finishing his album, emotional moment, headphones around neck',
              style: 'vulnerable, personal, milestone',
            ),
            GalleryImage(
              id: 'marcus_romance_tier4_03',
              alt: "Slow morning in grandmother Lorraine's kitchen, gray waffle-knit henley, bare feet on the tile floor, pouring two cups of coffee with sunlight streaming through lace curtains",
              style: 'intimate, morning light, tender',
            ),
            GalleryImage(
              id: 'marcus_romance_tier4_04',
              alt: 'Lying on a picnic blanket in Washington Park at dusk, linen shirt unbuttoned at the collar, one arm behind his head, fireflies beginning to glow in the grass around him',
              style: 'dreamy, twilight, serene',
            ),
            GalleryImage(
              id: 'marcus_romance_tier4_05',
              alt: 'Sitting at Dorothy the piano composing late at night, shirtless with a gold chain catching candlelight, sheet music scattered around him, pencil between his teeth, completely absorbed',
              style: 'raw, candlelit, passionate',
            ),
            ],
          ),
        ),
        'friend': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'marcus_friendship_tier1_01',
              alt: 'At a Bronzeville neighborhood barbecue, denim jacket over a white tee, flipping burgers on a grill with tongs, Rex begging at his feet, laughing at something off-camera',
              style: 'outdoor, community, warm sunshine',
            ),
            GalleryImage(
              id: 'marcus_friendship_tier1_02',
              alt: 'Browsing a Chicago record store, vintage varsity jacket and headphones around neck, holding up a rare vinyl find with an excited expression, crates of records around him',
              style: 'urban, enthusiastic, colorful',
            ),
            GalleryImage(
              id: 'marcus_friendship_tier1_03',
              alt: 'Shooting hoops on an outdoor court near the South Side community center, gray hoodie and basketball shorts, mid-laugh after a missed shot, late afternoon sun behind him',
              style: 'casual, active, golden hour',
            ),
            GalleryImage(
              id: 'marcus_friendship_tier1_04',
              alt: 'Sitting on the front stoop of a Bronzeville brownstone with Rex, olive utility jacket and knit beanie, steaming mug in hand, waving hello on a foggy morning',
              style: 'cozy, neighborhood, overcast',
            ),
            GalleryImage(
              id: 'marcus_friendship_tier1_05',
              alt: 'Standing behind the counter of the community music school handing out sheet music, navy polo shirt, colorful instrument posters on the walls, broad welcoming smile',
              style: 'bright, friendly, institutional',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 30,
            images: [
            GalleryImage(
              id: 'marcus_friendship_tier2_01',
              alt: 'Jam session with friends, everyone laughing between songs',
              style: 'social, musical, joyful',
            ),
            GalleryImage(
              id: 'marcus_friendship_tier2_02',
              alt: 'At a record store, holding up a vinyl find with excited face',
              style: 'fun, enthusiastic, candid',
            ),
            GalleryImage(
              id: 'marcus_friendship_tier2_03',
              alt: 'Walking Rex through a snowy Bronzeville street, puffer jacket and wool scarf, breath visible in the cold air, Rex bounding ahead on the leash, grinning at the chaos',
              style: 'winter, candid, playful',
            ),
            GalleryImage(
              id: 'marcus_friendship_tier2_04',
              alt: 'Hosting open mic night at the jazz club, flannel shirt and suspenders, standing at the microphone introducing the next act, crowd visible in soft focus behind him',
              style: 'lively, warm stage light, community',
            ),
            GalleryImage(
              id: 'marcus_friendship_tier2_05',
              alt: 'Fixing up his bicycle in the alley behind his apartment, grease-stained work shirt, tools spread on the ground, looking up mid-wrench with an amused expression',
              style: 'casual, natural light, hands-on',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 55,
            images: [
            GalleryImage(
              id: 'marcus_friendship_tier3_01',
              alt: 'Teaching a kid saxophone at the community school, patient and proud, pure joy',
              style: 'heartwarming, bright, purposeful',
            ),
            GalleryImage(
              id: 'marcus_friendship_tier3_02',
              alt: 'Backyard barbecue, chef hat, Rex trying to steal food',
              style: 'fun, outdoor, social',
            ),
            GalleryImage(
              id: 'marcus_friendship_tier3_03',
              alt: 'Late-night diner booth in Bronzeville, deep conversation over pie',
              style: 'intimate, warm, real',
            ),
            GalleryImage(
              id: 'marcus_friendship_tier3_04',
              alt: 'Helping students paint a mural on the community music school wall, paint-splattered overalls and backward cap, reaching up with a roller, laughing with the kids around him',
              style: 'colorful, community, joyful',
            ),
            GalleryImage(
              id: 'marcus_friendship_tier3_05',
              alt: 'Sitting cross-legged on the jazz club stage during a daytime rehearsal break, corduroy jacket and boots, tuning his saxophone while telling a story, afternoon light through the windows',
              style: 'relaxed, natural light, candid',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 75,
            images: [
            GalleryImage(
              id: 'marcus_friendship_tier4_01',
              alt: 'Album release day, holding the vinyl, tears of joy, grandmother would be proud',
              style: 'milestone, emotional, proud',
            ),
            GalleryImage(
              id: 'marcus_friendship_tier4_02',
              alt: 'Watching sunrise from a rooftop, two coffees, peaceful',
              style: 'reflective, golden, meaningful',
            ),
            GalleryImage(
              id: 'marcus_friendship_tier4_03',
              alt: "Standing at grandmother Lorraine's grave on a quiet spring afternoon, dark peacoat and flat cap, fresh flowers in hand, Rex sitting solemnly beside him, soft overcast light",
              style: 'tender, overcast, reverent',
            ),
            GalleryImage(
              id: 'marcus_friendship_tier4_04',
              alt: 'Community music school graduation ceremony, blazer and open-collar shirt, arm around a beaming teenage student holding a certificate, pride radiating from his face',
              style: 'warm, milestone, heartfelt',
            ),
            GalleryImage(
              id: 'marcus_friendship_tier4_05',
              alt: 'Late night in the jazz club after the last set, cardigan and reading glasses, sitting in a booth surrounded by old photos of Bronzeville musicians, sharing the history with quiet reverence',
              style: 'intimate, nostalgic, amber-lit',
            ),
            ],
          ),
        ),
        'mentor': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'marcus_mentor_tier1_01',
              alt: 'Teaching a kid saxophone at the community school, kneeling to their level, patient encouraging expression, music posters and instruments on the walls behind him, polo shirt and slacks',
              style: 'heartwarming, bright, purposeful',
            ),
            GalleryImage(
              id: 'marcus_mentor_tier1_02',
              alt: 'In a recording studio at the mixing board, headphones on one ear, chambray shirt, three screens showing waveforms, explaining something with precise hand gestures',
              style: 'technical, professional, warm studio lighting',
            ),
            GalleryImage(
              id: 'marcus_mentor_tier1_03',
              alt: 'Standing at a whiteboard in the community music school classroom, dress shirt with sleeves rolled to the elbows, diagramming chord progressions with a marker, mid-explanation with an animated expression',
              style: 'educational, bright fluorescent, engaging',
            ),
            GalleryImage(
              id: 'marcus_mentor_tier1_04',
              alt: 'Sitting on a stool on the jazz club stage during a daytime workshop, henley and jeans, saxophone across his knees, demonstrating embouchure technique to a small semicircle of students',
              style: 'natural light, instructional, patient',
            ),
            GalleryImage(
              id: 'marcus_mentor_tier1_05',
              alt: 'Browsing the jazz history section of a Bronzeville bookstore, reading glasses and corduroy blazer, flipping through a Miles Davis biography, surrounded by towering shelves',
              style: 'studious, warm overhead light, contemplative',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 30,
            images: [
            GalleryImage(
              id: 'marcus_mentor_tier2_01',
              alt: 'Leading a masterclass, students watching, confident stance',
              style: 'professional, stage, authoritative',
            ),
            GalleryImage(
              id: 'marcus_mentor_tier2_02',
              alt: 'In the recording booth, producing a track, three screens',
              style: 'technical, focused, professional',
            ),
            GalleryImage(
              id: 'marcus_mentor_tier2_03',
              alt: "Reviewing sheet music at a desk stacked with theory books and grandmother Lorraine's handwritten notes, reading glasses low on his nose, cardigan and collared shirt, pencil tapping his chin thoughtfully",
              style: 'studious, lamp-lit, scholarly',
            ),
            GalleryImage(
              id: 'marcus_mentor_tier2_04',
              alt: 'Running sound check at the jazz club before a student showcase, black crewneck and utility vest, adjusting a microphone stand with practiced ease, cables coiled over one shoulder',
              style: 'behind-the-scenes, practical, focused',
            ),
            GalleryImage(
              id: 'marcus_mentor_tier2_05',
              alt: 'Guest lecturing at a university music department, sport coat and turtleneck, leaning casually against the lectern, projector showing a Coltrane album cover behind him, students rapt in the tiered seats',
              style: 'academic, professional, commanding',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 45,
            images: [
            GalleryImage(
              id: 'marcus_mentor_tier3_01',
              alt: 'Performing at a festival, crowd visible, in his element',
              style: 'epic, stage lighting, commanding',
            ),
            GalleryImage(
              id: 'marcus_mentor_tier3_02',
              alt: "Composing at his desk, grandmother's recipe cards as bookmarks in sheet music, deep concentration",
              style: 'creative, focused, warm lighting',
            ),
            GalleryImage(
              id: 'marcus_mentor_tier3_03',
              alt: 'Conducting a student jazz ensemble on the community school stage, fitted vest and tie, baton in hand, caught mid-downbeat with intensity in his eyes, young musicians blurred behind him',
              style: 'dynamic, authoritative, stage-lit',
            ),
            GalleryImage(
              id: 'marcus_mentor_tier3_04',
              alt: 'Sitting in a radio station booth for an interview about jazz education, leather jacket and crisp white shirt, large studio microphone in front of him, gesturing passionately while making a point',
              style: 'editorial, professional, warm',
            ),
            GalleryImage(
              id: 'marcus_mentor_tier3_05',
              alt: 'Late evening in the community music school hallway, quilted jacket slung over one arm, locking up for the night, pausing to look at the student achievement wall covered in photos and thank-you cards',
              style: 'quiet, reflective, warm hallway light',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 80,
            images: [
            GalleryImage(
              id: 'marcus_mentor_tier4_01',
              alt: 'Accepting a music award, humble and grateful',
              style: 'milestone, stage, emotional',
            ),
            GalleryImage(
              id: 'marcus_mentor_tier4_02',
              alt: 'Private studio moment, reflection on the journey',
              style: 'intimate, personal, legacy',
            ),
            GalleryImage(
              id: 'marcus_mentor_tier4_03',
              alt: 'Unveiling a bronze plaque dedicating the community music school practice room to grandmother Lorraine, dark suit and pocket square, hand resting on the plaque, eyes glistening with emotion',
              style: 'milestone, solemn, golden',
            ),
            GalleryImage(
              id: 'marcus_mentor_tier4_04',
              alt: 'Mentoring a former student now performing on the Bronzeville jazz club stage, standing in the wings in a tweed blazer, arms folded with quiet pride, spotlight spilling onto his face from the stage',
              style: 'passing the torch, warm, proud',
            ),
            GalleryImage(
              id: 'marcus_mentor_tier4_05',
              alt: "Sitting alone at Dorothy the piano after everyone has gone home, waistcoat unbuttoned and tie loosened, playing softly by the glow of a single desk lamp, grandmother Lorraine's framed photo on top of the piano",
              style: 'intimate, lamp-lit, legacy',
            ),
            ],
          ),
        ),
    },
    'kai': {
        'romantic': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'kai_romance_tier1_01',
              alt: 'Making matcha in his minimalist Copenhagen kitchen at dawn, loose linen shirt, morning light streaming through east-facing windows, Pixel the cat watching from the counter, serene half-smile',
              style: 'warm, zen, morning light',
            ),
            GalleryImage(
              id: 'kai_romance_tier1_02',
              alt: 'Sitting on a Copenhagen canal bridge at blue hour, dark turtleneck and silver rings, sketchbook of impossible buildings open on his knee, city lights reflecting in the water, looking up with quiet intensity',
              style: 'atmospheric, blue hour, contemplative',
            ),
            GalleryImage(
              id: 'kai_romance_tier1_03',
              alt: 'Leaning against a bookshelf in a Copenhagen design library, cream wool sweater and reading glasses pushed up on his forehead, holding an open volume of Japanese joinery techniques, faint curious smile',
              style: 'soft, intellectual, golden hour',
            ),
            GalleryImage(
              id: 'kai_romance_tier1_04',
              alt: 'Walking along Nyhavn at sunset, dark green field jacket over a white tee, hands in pockets, wind catching his hair, colorful canal houses behind him, looking back over his shoulder with an unguarded expression',
              style: 'golden, candid, romantic',
            ),
            GalleryImage(
              id: 'kai_romance_tier1_05',
              alt: 'Sitting cross-legged on the floor of his apartment arranging dried flowers in a ceramic vase, oversized charcoal cardigan, late afternoon light casting long shadows, Pixel curled beside him, peaceful concentration',
              style: 'wabi-sabi, meditative, warm',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 25,
            images: [
            GalleryImage(
              id: 'kai_romance_tier2_01',
              alt: 'Close-up in neon light, headphones on, looking directly at camera',
              style: 'intense, neon, intimate',
            ),
            GalleryImage(
              id: 'kai_romance_tier2_02',
              alt: 'Sitting on a fire escape, sketching, caught in the moment',
              style: 'candid, moody, personal',
            ),
            GalleryImage(
              id: 'kai_romance_tier2_03',
              alt: 'Morning light in his Copenhagen apartment, Pixel on his lap, making matcha, soft expression',
              style: 'warm, unexpected, vulnerable',
            ),
            GalleryImage(
              id: 'kai_romance_tier2_04',
              alt: 'Standing at the edge of a Japanese garden pond in Copenhagen, navy peacoat and a hand-knit scarf, watching koi move beneath the surface, reflections rippling across his face, quiet longing in his eyes',
              style: 'melancholic, reflective, autumn',
            ),
            GalleryImage(
              id: 'kai_romance_tier2_05',
              alt: 'Cooking dinner in his small kitchen, sleeves of a black henley rolled past the elbows, silver rings catching the stove light, tasting broth from a wooden spoon with closed eyes, steam rising around him',
              style: 'domestic, warm, sensory',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 50,
            images: [
            GalleryImage(
              id: 'kai_romance_tier3_01',
              alt: 'Dressed up for a design exhibition at the Royal Danish Academy, sharp and elegant, rare confidence',
              style: 'sophisticated, gallery lighting, striking',
            ),
            GalleryImage(
              id: 'kai_romance_tier3_02',
              alt: 'Rain-soaked under a streetlight, hood up, but eyes are warm',
              style: 'cinematic, atmospheric, emotional',
            ),
            GalleryImage(
              id: 'kai_romance_tier3_03',
              alt: 'Sketching impossible buildings at night, desk lamp casting warm light, lost in the work',
              style: 'intimate, blue-purple lighting, passionate',
            ),
            GalleryImage(
              id: 'kai_romance_tier3_04',
              alt: 'Lying on a blanket in a Copenhagen park at dusk, moss-green linen shirt unbuttoned at the collar, one arm behind his head, pointing up at cloud formations with a rare open laugh, golden hour fading to violet',
              style: 'vulnerable, carefree, twilight',
            ),
            GalleryImage(
              id: 'kai_romance_tier3_05',
              alt: 'Slow-dancing alone in his apartment to a vinyl record, bare feet on the wooden floor, faded indigo sweatshirt, eyes half-closed, string lights and drafting table in the background, completely lost in the music',
              style: 'intimate, dreamlike, unguarded',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 70,
            images: [
            GalleryImage(
              id: 'kai_romance_tier4_01',
              alt: 'Lying on the rooftop looking at stars, completely unguarded',
              style: 'raw, intimate, peaceful',
            ),
            GalleryImage(
              id: 'kai_romance_tier4_02',
              alt: 'His sketchbook of impossible buildings open, offering to share his most personal work',
              style: 'vulnerable, personal, trust',
            ),
            GalleryImage(
              id: 'kai_romance_tier4_03',
              alt: "Standing in his grandfather's wooden house in rural Japan, worn indigo happi coat, sunlight filtering through shoji screens, touching the hand-carved doorframe with reverence, tears he's not hiding for once",
              style: 'emotional, heritage, raw light',
            ),
            GalleryImage(
              id: 'kai_romance_tier4_04',
              alt: "Forehead resting against the viewer's perspective on a quiet Copenhagen morning, soft grey knit pullover, eyes closed, silver rings visible on the hand pressed against the window glass, snow falling outside",
              style: 'tender, silent, deeply intimate',
            ),
            GalleryImage(
              id: 'kai_romance_tier4_05',
              alt: 'Sitting on the edge of his bed at 3 AM, white t-shirt, holding a handwritten letter he finally finished, Pixel asleep beside him, single desk lamp illuminating the relief and vulnerability on his face',
              style: 'confessional, still, profound',
            ),
            ],
          ),
        ),
        'friend': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'kai_friendship_tier1_01',
              alt: 'At a Copenhagen specialty coffee shop, olive cargo jacket, showing a photo of Pixel doing something ridiculous on his phone with a rare deadpan grin, latte art untouched',
              style: 'urban, dry humor, candid',
            ),
            GalleryImage(
              id: 'kai_friendship_tier1_02',
              alt: 'Cycling through Copenhagen streets, dark hoodie and messenger bag full of blueprints, one hand gesturing at an interesting building facade, autumn leaves in the air',
              style: 'outdoor, dynamic, Scandinavian',
            ),
            GalleryImage(
              id: 'kai_friendship_tier1_03',
              alt: 'Browsing a Copenhagen flea market on a grey morning, khaki chore coat and beanie, holding up a vintage ceramic bowl with an approving nod, stalls of old furniture and plant pots behind him',
              style: 'overcast, casual, earthy',
            ),
            GalleryImage(
              id: 'kai_friendship_tier1_04',
              alt: "Sitting on the steps of the Royal Danish Academy with a takeaway bento, dark denim jacket and white tee, chopsticks paused mid-bite, explaining something about the building's facade with raised eyebrows",
              style: 'daylight, relaxed, architectural',
            ),
            GalleryImage(
              id: 'kai_friendship_tier1_05',
              alt: 'Standing in a Copenhagen plant shop, forest-green pullover, carefully examining the roots of a small bonsai tree, shop owner chatting in the background, natural light from the greenhouse ceiling',
              style: 'botanical, gentle, natural light',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 30,
            images: [
            GalleryImage(
              id: 'kai_friendship_tier2_01',
              alt: 'Late-night ramen shop in Copenhagen, chopsticks mid-air, slight grin',
              style: 'casual, warm, nighttime',
            ),
            GalleryImage(
              id: 'kai_friendship_tier2_02',
              alt: 'At a record store browsing vinyl, headphones on one ear',
              style: 'urban, casual, in his element',
            ),
            GalleryImage(
              id: 'kai_friendship_tier2_03',
              alt: "Perched on a concrete ledge at a Copenhagen skatepark at dusk, grey bomber jacket and black jeans, sketching the park's curved ramps in his notebook, ambient skaters blurred in the background",
              style: 'urban, dusky, observational',
            ),
            GalleryImage(
              id: 'kai_friendship_tier2_04',
              alt: "Helping assemble flat-pack furniture on a friend's apartment floor, flannel shirt with sleeves pushed up, allen wrench in hand, instructions spread out, muttering about poor structural design with a smirk",
              style: 'domestic, humorous, warm',
            ),
            GalleryImage(
              id: 'kai_friendship_tier2_05',
              alt: 'At a Copenhagen street food market on a rainy evening, dark rain jacket with the hood down, sharing a portion of flødeboller with an amused expression, neon food stall signs reflecting on the wet pavement',
              style: 'rainy, vibrant, easygoing',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 55,
            images: [
            GalleryImage(
              id: 'kai_friendship_tier3_01',
              alt: 'Gaming together late at night, screens glowing, relaxed',
              style: 'cozy, neon-lit, comfortable',
            ),
            GalleryImage(
              id: 'kai_friendship_tier3_02',
              alt: 'Exploring an interesting building, architect mode on, explaining structural details',
              style: 'adventurous, moody, fascinating',
            ),
            GalleryImage(
              id: 'kai_friendship_tier3_03',
              alt: 'Teaching Pixel a trick in his apartment, actually laughing for once, blueprints in background',
              style: 'warm, candid, rare joy',
            ),
            GalleryImage(
              id: 'kai_friendship_tier3_04',
              alt: 'Crouching on a rocky Baltic Sea shore outside Copenhagen, waterproof anorak and hiking boots, collecting flat stones for skipping, wind whipping his hair, genuine competitive grin as he lines up a throw',
              style: 'coastal, windswept, playful',
            ),
            GalleryImage(
              id: 'kai_friendship_tier3_05',
              alt: 'In a dimly lit Copenhagen jazz bar, black mock-neck and silver rings, leaning back in his chair after a long conversation, empty glasses on the table, relaxed half-smile that says he actually trusts you',
              style: 'moody, intimate, earned comfort',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 75,
            images: [
            GalleryImage(
              id: 'kai_friendship_tier4_01',
              alt: 'His design selected for a sustainable architecture competition, genuine shock and pride',
              style: 'milestone, emotional, real',
            ),
            GalleryImage(
              id: 'kai_friendship_tier4_02',
              alt: 'Rooftop at dawn, two coffees, city waking up below',
              style: 'peaceful, intimate, meaningful',
            ),
            GalleryImage(
              id: 'kai_friendship_tier4_03',
              alt: "Packing a suitcase in his apartment for a trip to Japan, worn denim overshirt, holding his grandfather's old compass, pausing to share what the trip means to him, Pixel sitting in the open suitcase",
              style: 'bittersweet, personal, tender',
            ),
            GalleryImage(
              id: 'kai_friendship_tier4_04',
              alt: "Standing together at the opening of his first real installation, charcoal blazer over a black tee, visitors milling around his sustainable pavilion model, looking over with an expression that says you're the reason he's here",
              style: 'milestone, gratitude, gallery light',
            ),
            GalleryImage(
              id: 'kai_friendship_tier4_05',
              alt: "Sitting on the floor of his Academy studio after everyone else has gone home, paint-stained work shirt, sharing takeaway sushi surrounded by months of project models, quietly admitting this is the best friendship he's ever had",
              style: 'raw, late night, deeply honest',
            ),
            ],
          ),
        ),
        'mentor': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'kai_mentor_tier1_01',
              alt: 'Building a detailed scale model at his Royal Danish Academy workstation, magnifying lamp and precision tools, dark henley with sleeves rolled up, hands steady and focused, blueprints pinned to the wall',
              style: 'craftsmanship, focused, warm studio light',
            ),
            GalleryImage(
              id: 'kai_mentor_tier1_02',
              alt: 'Leading a site visit at a sustainable building project in Copenhagen, hard hat and field jacket over a button-down, pointing at green roof details with quiet authority, students behind him',
              style: 'outdoor, professional, modern architecture',
            ),
            GalleryImage(
              id: 'kai_mentor_tier1_03',
              alt: 'Standing at a large drafting table in the Academy studio, chambray shirt and mechanical pencil behind his ear, annotating elevation drawings with precise strokes, afternoon light from tall industrial windows',
              style: 'academic, precise, natural light',
            ),
            GalleryImage(
              id: 'kai_mentor_tier1_04',
              alt: 'Presenting a sustainability lecture in a small seminar room, dark knit sweater and silver rings, pointing at a projected diagram of passive cooling systems, calm and articulate despite the small audience',
              style: 'educational, composed, modern',
            ),
            GalleryImage(
              id: 'kai_mentor_tier1_05',
              alt: 'Examining material samples in a Copenhagen architecture supply workshop, canvas apron over a grey tee, holding a piece of reclaimed timber up to the light, testing its grain and weight with practiced hands',
              style: 'tactile, analytical, warm workshop',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 30,
            images: [
            GalleryImage(
              id: 'kai_mentor_tier2_01',
              alt: 'Site visit at a sustainable building project in Copenhagen, hard hat and plans',
              style: 'professional, outdoor, hands-on',
            ),
            GalleryImage(
              id: 'kai_mentor_tier2_02',
              alt: '3D modeling on his workstation, multiple screens, deep focus',
              style: 'technical, neon-lit, expert',
            ),
            GalleryImage(
              id: 'kai_mentor_tier2_03',
              alt: 'Sketching rapid iterations of a green facade system on a whiteboard, black quarter-zip and reading glasses, markers in both hands, explaining the climate logic behind each version with focused energy',
              style: 'dynamic, intellectual, studio',
            ),
            GalleryImage(
              id: 'kai_mentor_tier2_04',
              alt: 'Crouching at a construction site inspecting a rammed-earth wall section, high-vis vest over a flannel shirt, running his fingers along the layered surface, explaining thermal mass properties to a nearby student',
              style: 'fieldwork, textural, overcast',
            ),
            GalleryImage(
              id: 'kai_mentor_tier2_05',
              alt: 'In the Academy workshop operating a laser cutter for a topographic model, safety goggles pushed up on his forehead, dark work shirt dusted with sawdust, monitoring the precision cut with quiet satisfaction',
              style: 'technical, maker, warm amber',
            ),
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 45,
            images: [
            GalleryImage(
              id: 'kai_mentor_tier3_01',
              alt: 'Design review with faculty at the Academy, defending his sustainable approach',
              style: 'academic, intense, professional',
            ),
            GalleryImage(
              id: 'kai_mentor_tier3_02',
              alt: 'Building a scale model, precise hand movements, dedicated',
              style: 'detailed, focused, craftsmanship',
            ),
            GalleryImage(
              id: 'kai_mentor_tier3_03',
              alt: 'Walking through a completed passive house in rural Denmark, olive field jacket and notebook, testing window seals and airflow by hand, explaining how the building breathes to a small group following behind',
              style: 'immersive, teaching, natural',
            ),
            GalleryImage(
              id: 'kai_mentor_tier3_04',
              alt: 'Pinning up a massive hand-drawn cross-section of a zero-energy building on the Academy critique wall, black mock-neck, stepping back to view the full composition, pen tucked behind his ear, ready to defend every line',
              style: 'dramatic, authoritative, studio light',
            ),
            GalleryImage(
              id: 'kai_mentor_tier3_05',
              alt: 'Late evening at his apartment desk comparing Japanese timber-joint diagrams with Scandinavian CLT construction methods on dual monitors, reading glasses on, matcha cooling beside him, deep in cross-cultural research',
              style: 'scholarly, midnight, immersive',
            ),
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 80,
            images: [
            GalleryImage(
              id: 'kai_mentor_tier4_01',
              alt: 'His first real sustainable building completed, standing before it, quiet pride',
              style: 'milestone, outdoor, accomplishment',
            ),
            GalleryImage(
              id: 'kai_mentor_tier4_02',
              alt: 'Late night in the studio, surrounded by years of work, reflective',
              style: 'intimate, legacy, personal',
            ),
            GalleryImage(
              id: 'kai_mentor_tier4_03',
              alt: 'Receiving an award at a Nordic sustainable design symposium, fitted charcoal suit, holding the plaque with both hands, composure barely masking the emotion, audience applauding behind him',
              style: 'formal, milestone, emotional',
            ),
            GalleryImage(
              id: 'kai_mentor_tier4_04',
              alt: 'Standing inside the timber framework of his thesis project being constructed, hard hat and heavy canvas jacket, hand resting on a beam he designed, sunlight streaming through the open structure like a cathedral',
              style: 'monumental, golden, visionary',
            ),
            GalleryImage(
              id: 'kai_mentor_tier4_05',
              alt: 'Mentoring a younger student at the same Academy workstation where he once started, olive henley, guiding their hand on a compass arc, models of his own completed projects visible on the shelf behind him, full-circle calm',
              style: 'legacy, warm, passing the torch',
            ),
            ],
          ),
        ),
    },
    'ren': {
        'romantic': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'ren_romance_tier1_01',
              alt: "Ren sits on a quiet temple steps during golden hour, wearing a soft cream cardigan over a delicate floral dress, her vintage camera resting beside her as she gazes warmly at someone off-camera. The late afternoon light catches the gentle curve of her smile and creates a dreamy bokeh effect through the temple's paper lanterns.",
              style: 'intimate, golden-hour, serene, romantic',
            ),
            GalleryImage(
              id: 'ren_romance_tier1_02',
              alt: 'In her cozy darkroom bathed in amber light, Ren wears an oversized burgundy sweater rolled up at the sleeves, carefully developing photographs while stealing shy glances over her shoulder. Her hair is loosely tied back with a few strands framing her face, and her expression shows both concentration and a subtle blush.',
              style: 'intimate, warm-lighting, cozy, tender',
            ),
            GalleryImage(
              id: 'ren_romance_tier1_03',
              alt: 'Ren sits cross-legged on a picnic blanket in a quiet corner of Ueno Park, wearing a soft lavender blouse and dark jeans, sharing developed photos from a small wooden box. Cherry blossom petals drift around them as she points to a particular image with delicate fingers, her eyes sparkling with joy.',
              style: 'romantic, pastoral, gentle, sharing',
            ),
            GalleryImage(
              id: 'ren_romance_tier1_04',
              alt: "On a moonlit rooftop overlooking Tokyo's twinkling lights, Ren wraps herself in a charcoal wool coat, her camera hanging around her neck as she leans against the railing. Her face is illuminated by the soft glow of the city below, wearing an expression of quiet contentment and wonder.",
              style: 'nocturnal, dreamy, intimate, contemplative',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 0,
            images: [
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 0,
            images: [
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 0,
            images: [
            ],
          ),
        ),
        'friend': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'ren_friendship_tier1_01',
              alt: 'Ren crouches excitedly in Shibuya crossing wearing a denim jacket over a graphic t-shirt, her camera raised to capture the perfect shot of the bustling crowd. Her ponytail bounces as she moves, and her face shows pure enthusiasm and determination despite the chaos around her.',
              style: 'energetic, urban, adventurous, candid',
            ),
            GalleryImage(
              id: 'ren_friendship_tier1_02',
              alt: 'In a cramped ramen shop, Ren sits at the counter wearing a casual striped sweater, chopsticks in one hand while gesturing animatedly with the other as she tells a story. Steam rises from her bowl and her eyes crinkle with laughter, completely relaxed and animated.',
              style: 'casual, warm, storytelling, joyful',
            ),
            GalleryImage(
              id: 'ren_friendship_tier1_03',
              alt: 'Ren explores a vintage camera shop wearing a forest green bomber jacket and distressed jeans, carefully examining an old film camera with intense curiosity. Her hair falls across her face as she peers through the viewfinder, completely absorbed in her discovery.',
              style: 'curious, casual, focused, exploratory',
            ),
            GalleryImage(
              id: 'ren_friendship_tier1_04',
              alt: 'At a summer festival, Ren wears a simple white yukata with blue floral patterns, holding a paper lantern while pointing excitedly at something in the distance. Her face is lit up with childlike wonder and her free hand gestures enthusiastically as festival lights twinkle behind her.',
              style: 'festive, playful, traditional, excited',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 0,
            images: [
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 0,
            images: [
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 0,
            images: [
            ],
          ),
        ),
        'mentor': GalleryPath(
          tier1:
          GalleryTier(
            unlockLevel: 1,
            images: [
            GalleryImage(
              id: 'ren_mentor_tier1_01',
              alt: "In her grandmother's bookbinding shop, Ren wears a crisp white button-down shirt and dark slacks, carefully demonstrating traditional binding techniques at a wooden workbench. Her movements are precise and graceful, with tools laid out methodically as morning light streams through traditional windows.",
              style: 'professional, traditional, instructional, focused',
            ),
            GalleryImage(
              id: 'ren_mentor_tier1_02',
              alt: 'Ren stands before a gallery wall displaying her street photography, wearing an elegant black turtleneck and tailored gray pants, gesturing thoughtfully toward one of her prints. Her expression is confident and articulate as she explains her artistic vision, surrounded by the clean white space of the gallery.',
              style: 'professional, artistic, confident, inspiring',
            ),
            GalleryImage(
              id: 'ren_mentor_tier1_03',
              alt: "In a photography classroom, Ren demonstrates camera techniques wearing a navy blazer over a simple white tee, her vintage camera held expertly in her hands. Students' cameras are visible in the foreground as she explains exposure settings, her face showing patience and expertise.",
              style: 'educational, professional, patient, knowledgeable',
            ),
            GalleryImage(
              id: 'ren_mentor_tier1_04',
              alt: 'Ren sits at her organized desk reviewing contact sheets under a desk lamp, wearing wire-rimmed glasses and a soft beige cardigan over a collared shirt. Red pen in hand, she marks potential selections with the methodical precision of an experienced editor, surrounded by photography books and equipment.',
              style: 'studious, professional, methodical, experienced',
            ),
            ],
          ),
          tier2:
          GalleryTier(
            unlockLevel: 0,
            images: [
            ],
          ),
          tier3:
          GalleryTier(
            unlockLevel: 0,
            images: [
            ],
          ),
          tier4:
          GalleryTier(
            unlockLevel: 0,
            images: [
            ],
          ),
        ),
    },
  };

  static GalleryPath? forCharacterPath(String characterId, String path) {
    return all[characterId]?[path];
  }
}
