UPDATE public.communication_styles
SET is_active = false
WHERE axis = 'roleplay'
  AND slug IN (
    'natural',
    'supportive',
    'provocative',
    'intellectual',
    'mysterious'
  );
