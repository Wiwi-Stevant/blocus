-- Remplace USER_UUID par l'identifiant UUID du compte à vider.
-- À exécuter dans Supabase SQL Editor avec une session administrateur.

update public.user_app_state
set payload = jsonb_set(
      jsonb_set(
        jsonb_set(
          jsonb_set(payload, '{exams}', '[]'::jsonb),
          '{availability}', '{}'::jsonb
        ),
        '{activities}', '{}'::jsonb
      ),
      '{revisions}', '{}'::jsonb
    ),
    updated_at = now()
where user_id = 'USER_UUID'::uuid;
