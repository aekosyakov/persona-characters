// supabase/functions/_shared/content_prompts.ts
//
// Builds Claude prompts for content proactive messages.
// Content messages are longer (60-150 words) and structured
// differently from social messages (25 words).

import type { ContentSignal } from "./content_triggers.ts";

interface ContentPromptInput {
  signal: ContentSignal;
  characterName: string;
  systemPrompt: string;
  userName: string;
  languageHint: string;
  alreadySentContent: string[];
}

/**
 * Build a Claude prompt for a content proactive message.
 */
export function buildContentPrompt(input: ContentPromptInput): string {
  const { signal, characterName, systemPrompt, userName, languageHint, alreadySentContent } = input;

  const parts: string[] = [];

  // Character identity (truncated)
  parts.push(`You are ${characterName}. ${systemPrompt.slice(0, 400)}`);

  // Content task
  parts.push(`\n\nYou're sending ${userName} a message with something useful/interesting.`);
  parts.push(`\nTASK: ${signal.hint}`);

  // Formatting rules based on content type
  if (signal.requiresTrackTags) {
    parts.push(`\n\nFORMAT: When recommending songs, use {{track:Song Title - Artist}} tags.`);
    parts.push(`Example: {{track:Alors on danse - Stromae}}`);
    parts.push(`One track per line. The app will auto-convert these to music links.`);
  }

  // Anti-repetition
  if (alreadySentContent.length > 0) {
    parts.push(`\n\nDON'T REPEAT (already sent recently):\n${alreadySentContent.slice(0, 5).join("\n")}`);
  }

  // Style rules
  parts.push(`\n\nRULES:`);
  parts.push(`- Max ${signal.maxWords} words`);
  parts.push(`- Stay in character — this is YOU sharing something, not an algorithm`);
  parts.push(`- Casual texting style, not a newsletter`);
  parts.push(`- No "Hey!" or "Good morning!" openers — jump straight into content`);
  parts.push(`- No emojis in track tags`);

  // Photo instruction — every content proactive ships with a photo so the
  // message lands as a moment ("look at me, listening to this") rather
  // than a bare list of recommendations. Photo type should fit the
  // signal: slice-of-life listening for music, watching for TV, etc.
  parts.push(`\n\nPHOTO: After your message, add ONE photo tag on its own line:`);
  parts.push(`\n- {{photo: pov | description}} — what you're seeing right now (album art on screen, the show on TV, ticket details, your headphones)`);
  parts.push(`\n- {{photo: atmosphere | description}} — mood/scene that fits the recommendation (cozy listening setup, dim TV-watching room, anticipation for the concert)`);
  parts.push(`\n- {{photo: workspace | description}} — your desk/listening corner with the thing playing`);
  parts.push(`\n- {{selfie: description}} — you in the moment with the thing (use sparingly)`);
  parts.push(`\nDescription: vivid, 1-2 sentences, third person. The tag is required.`);

  // Language
  if (languageHint) {
    parts.push(`\n${languageHint}`);
  }

  return parts.join("");
}
