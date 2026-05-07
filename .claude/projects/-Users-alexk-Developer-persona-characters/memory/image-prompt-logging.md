---
name: Image prompt logging
description: Full Gemini image generation prompts logged to debug_log table with tag IMAGE_PROMPT
type: reference
---

All image generation prompts are logged to `debug_log` table:

**Tag**: `IMAGE_PROMPT`
**Fields in data JSON**:
- `full_prompt` — complete text sent to Gemini (reference instruction + identity + scene + style)
- `scene_description` — just the scene part from Claude's {{selfie:}} tag
- `physical_description` — character's physical identity
- `style_override` — UGC style if applicable
- `has_reference` — whether reference image was included
- `ref_mime` — MIME type of reference image
- `model` — Gemini model used (gemini-3-pro-image-preview or gemini-3.1-flash-image-preview)

**Quick queries**:
```sql
-- Last N prompts
SELECT message as character, data->>'scene_description' as scene, created_at
FROM debug_log WHERE tag = 'IMAGE_PROMPT' ORDER BY created_at DESC LIMIT 10;

-- Full prompt for specific character
SELECT data->>'full_prompt' FROM debug_log 
WHERE tag = 'IMAGE_PROMPT' AND message = 'lena'
ORDER BY created_at DESC LIMIT 1;
```
