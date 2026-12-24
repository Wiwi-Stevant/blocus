-- Exécuter dans Supabase SQL Editor.
-- Ce test utilise automatiquement la première classe où ton UID appartient,
-- donc ne remplace aucun texte "CLASS_UUID".
--
-- Attention : SQL Editor est généralement une session administrateur.
-- auth.uid() peut donc être NULL dans cet éditeur. Pour tester RLS avec
-- l'identité d'un utilisateur réel, utilise l'application ou une requête
-- Supabase authentifiée avec ce compte.

select auth.uid() as utilisateur_auth;

select id, name, invite_code, owner_id
from public.classes
order by created_at desc;

select class_id, user_id, role
from public.class_members
where user_id = auth.uid();

with ma_classe as (
  select c.id
  from public.classes c
  where c.owner_id = auth.uid()
     or exists (
       select 1
       from public.class_members cm
       where cm.class_id = c.id
         and cm.user_id = auth.uid()
     )
  order by c.created_at desc
  limit 1
)
select
  ma_classe.id as class_uuid,
  public.is_class_member(ma_classe.id) as est_membre,
  public.is_class_owner(ma_classe.id) as est_createur
from ma_classe;

with ma_classe as (
  select c.id
  from public.classes c
  where c.owner_id = auth.uid()
     or exists (
       select 1
       from public.class_members cm
       where cm.class_id = c.id
         and cm.user_id = auth.uid()
     )
  order by c.created_at desc
  limit 1
)
select cs.id, cs.class_id, cs.title, cs.uploaded_by
from public.class_syntheses cs
join ma_classe on ma_classe.id = cs.class_id;

with ma_classe as (
  select c.id
  from public.classes c
  where c.owner_id = auth.uid()
     or exists (
       select 1
       from public.class_members cm
       where cm.class_id = c.id
         and cm.user_id = auth.uid()
     )
  order by c.created_at desc
  limit 1
)
select cq.id, cq.class_id, cq.title, cq.uploaded_by
from public.class_quizzes cq
join ma_classe on ma_classe.id = cq.class_id;

with ma_classe as (
  select c.id
  from public.classes c
  where c.owner_id = auth.uid()
     or exists (
       select 1
       from public.class_members cm
       where cm.class_id = c.id
         and cm.user_id = auth.uid()
     )
  order by c.created_at desc
  limit 1
)
select ts.class_id, ts.remaining_seconds, ts.running, ts.ends_at
from public.class_timer_state ts
join ma_classe on ma_classe.id = ts.class_id;
