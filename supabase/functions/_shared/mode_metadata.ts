// Universal per-mode metadata. 10 modes (the V1 active roleplay set after
// sub-spec C). Tones (flirty/sarcastic/chill/natural) are NOT here — they
// don't change visual aesthetics.
//
// Used by photo_pipeline.ts to compose mode visual patches into the final
// image gen prompt. The client has its own mirror of card_bullets for
// rendering Mode unlock cards in Pulse.

export interface ModeMetadata {
  slug: string;
  display_name: string;
  icon: string;

  /** Visual patch composed into the final image gen prompt. */
  visual_patch: {
    medium: string;
    negative: string;
  };

  /** 3-bullet description used by the client's Mode unlock card. */
  card_bullets: {
    voice: string;
    photos: string;
    ui: string;
  };
}

export const MODE_METADATA: Record<string, ModeMetadata> = {
  vampire: {
    slug: "vampire",
    display_name: "Vampire Mode",
    icon: "🧛",
    visual_patch: {
      medium: "gothic cinematic lighting, crimson shadows, velvet black accents, old city at night, subtle supernatural elegance, moonlight, romantic darkness",
      negative: "do not change face identity, do not make it horror/gore, do not force fangs unless explicitly requested",
    },
    card_bullets: {
      voice: "voice gets darker",
      photos: "photos get gothic night styling",
      ui: "chat gets crimson/violet accents",
    },
  },
  noir: {
    slug: "noir",
    display_name: "Noir Mode",
    icon: "🕵",
    visual_patch: {
      medium: "black and white film noir, hard shadows, rain-slicked city streets, cigarette smoke, low-key lighting, 1940s detective aesthetic, moody and atmospheric",
      negative: "do not change face identity, keep monochrome but preserve facial features clearly",
    },
    card_bullets: {
      voice: "voice turns hard-boiled",
      photos: "photos go black-and-white film noir",
      ui: "chat gets monochrome accents",
    },
  },
  samurai: {
    slug: "samurai",
    display_name: "Samurai Mode",
    icon: "⚔",
    visual_patch: {
      medium: "feudal Japan aesthetic, traditional textiles, paper lanterns, calm composition, restrained palette of indigo and earth tones, balanced and centered",
      negative: "do not change face identity, do not force armor or weapons unless contextually appropriate",
    },
    card_bullets: {
      voice: "voice becomes precise and quiet",
      photos: "photos get feudal Japan composition",
      ui: "chat gets indigo/earth accents",
    },
  },
  nerd: {
    slug: "nerd",
    display_name: "Nerd Mode",
    icon: "🤓",
    visual_patch: {
      medium: "geek aesthetic, soft warm bedroom or library lighting, books and tech around, glasses, comfortable layered clothing, intelligent calm composition",
      negative: "do not change face identity, keep clothing comfortable not stereotypical",
    },
    card_bullets: {
      voice: "voice goes excited about details",
      photos: "photos get cozy nerd aesthetic",
      ui: "chat gets warm bookish accents",
    },
  },
  poetic: {
    slug: "poetic",
    display_name: "Poetic Mode",
    icon: "🪶",
    visual_patch: {
      medium: "soft natural light, lyrical composition, autumnal palette, contemplative mood, slight haze, painterly framing, gentle melancholy",
      negative: "do not change face identity, keep palette muted not desaturated",
    },
    card_bullets: {
      voice: "voice becomes lyrical",
      photos: "photos get painterly soft light",
      ui: "chat gets autumnal warm accents",
    },
  },
  rockstar: {
    slug: "rockstar",
    display_name: "Rockstar Mode",
    icon: "🎸",
    visual_patch: {
      medium: "stage lights, electric energy, leather and band tees, backstage or arena vibes, high contrast warm-cool lighting, confident posture",
      negative: "do not change face identity, do not force generic leather costume — preserve character style",
    },
    card_bullets: {
      voice: "voice gets electric and confident",
      photos: "photos get stage-light energy",
      ui: "chat gets neon stage accents",
    },
  },
  royalty: {
    slug: "royalty",
    display_name: "Royalty Mode",
    icon: "👑",
    visual_patch: {
      medium: "regal aesthetic, rich fabrics in deep jewel tones, ornate room or palatial garden, formal posture, soft volumetric light, classical composition",
      negative: "do not change face identity, do not force a costume crown unless contextually appropriate",
    },
    card_bullets: {
      voice: "voice becomes regal and gracious",
      photos: "photos get palatial composition",
      ui: "chat gets royal jewel accents",
    },
  },
  astrology: {
    slug: "astrology",
    display_name: "Astrology Mode",
    icon: "🔮",
    visual_patch: {
      medium: "mystical aesthetic, cosmic dust, soft purple and indigo lighting, candles or crystals subtly placed, dreamy ethereal mood, celestial accents",
      negative: "do not change face identity, do not force occult costume — keep it character's natural style",
    },
    card_bullets: {
      voice: "voice gets mystical and contemplative",
      photos: "photos get celestial dreamy lighting",
      ui: "chat gets cosmic purple accents",
    },
  },
  anime: {
    slug: "anime",
    display_name: "Anime Mode",
    icon: "✨",
    visual_patch: {
      medium: "anime-inspired stylization while preserving photographic identity, slightly larger expressive eyes, vibrant color grading, dynamic light, soft cel-shading hints",
      negative: "do not transform into illustration, keep photographic realism with anime hints only",
    },
    card_bullets: {
      voice: "voice gets expressive and animated",
      photos: "photos get anime-stylized realism",
      ui: "chat gets vibrant accent colors",
    },
  },
  gen_z: {
    slug: "gen_z",
    display_name: "Gen Z Mode",
    icon: "💅",
    visual_patch: {
      medium: "modern Gen Z aesthetic, vibrant pop colors, casual confident pose, contemporary urban background, mirror-selfie energy, playful framing",
      negative: "do not change face identity, keep clothing on-trend but consistent with character",
    },
    card_bullets: {
      voice: "voice gets playful and current",
      photos: "photos get vibrant Gen Z aesthetic",
      ui: "chat gets pop-color accents",
    },
  },
};

export function getModeMetadata(slug: string | null | undefined): ModeMetadata | null {
  if (!slug) return null;
  return MODE_METADATA[slug] ?? null;
}

/** Composes a mode visual patch for image gen prompts. Empty string for
 *  no-mode / tone slugs. */
export function composeModeVisualPatch(slug: string | null | undefined): string {
  const meta = getModeMetadata(slug);
  if (!meta) return "";
  return `\n\nMODE: ${meta.visual_patch.medium}.\nMODE NEGATIVE: ${meta.visual_patch.negative}.`;
}
