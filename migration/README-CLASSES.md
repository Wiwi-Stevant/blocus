# Activation des classes collaboratives

Exécute `classes.sql` dans Supabase SQL Editor **après** `schema.sql`.

## Vérifications SQL

1. Les tables `classes`, `class_members`, `class_syntheses`, `class_quizzes` et `class_timer_state` doivent exister.
2. Les fonctions `create_class(text)` et `join_class(text)` doivent être exécutables par `authenticated`.
3. `class_timer_state` doit être inclus dans la publication `supabase_realtime`.

## Test rapide

1. Connecte-toi avec le compte A.
2. Ouvre Classes.
3. Crée une classe.
4. Copie son identifiant.
5. Connecte-toi avec le compte B (navigation privée ou autre navigateur).
6. Ouvre Classes et colle l’identifiant.
7. Vérifie que les deux comptes voient la même classe.
8. Depuis chaque compte, partage une synthèse ou un quiz.
9. Vérifie que le créateur peut supprimer les ressources de tous les membres.
10. Démarre le chrono depuis un compte et vérifie sa synchronisation dans l’autre.

## Permissions

- Tout membre peut lire les ressources de la classe.
- Tout membre peut partager une synthèse ou un quiz.
- Tout membre peut supprimer ses propres ressources.
- Le créateur peut supprimer toutes les ressources.
- Le créateur peut renommer/supprimer la classe.
- Un membre non-créateur peut quitter la classe.
- Le créateur ne peut pas quitter la classe : il doit la supprimer ou demander un transfert de propriété futur.
- Tous les membres peuvent contrôler le chrono dans ce MVP.

## Limites actuelles

- Les synthèses peuvent être partagées comme métadonnées/liens; les fichiers personnels sont copiés dans Storage lorsque le téléversement est autorisé.
- Les quiz externes (URL) et HTML peuvent être partagés.
- Le chrono est synchronisé par l'état Supabase/Realtime, mais il ne gère pas un minuteur distribué hors ligne avec horloge serveur.
- Le nom affiché des membres n'est pas affiché dans les ressources.
- Il n'y a pas encore de système de rôles modérateur au-delà du créateur.

## Ce que tu dois faire dans Supabase

1. Exécuter `classes.sql`.
   Après une mise à jour de ce fichier, relance-le entièrement dans SQL Editor.
   Cette version ajoute `source_had_file` aux synthèses de classe pour distinguer une synthèse sans fichier d'une synthèse dont le fichier n'a pas pu être copié.
2. Vérifier les tables, policies et fonctions dans le Dashboard.
3. Activer Realtime pour `class_timer_state` si le script ne l'a pas ajouté.
4. Tester avec au moins deux utilisateurs authentifiés.
5. Vérifier que A ne peut pas lire une classe à laquelle il n'a pas adhéré.
6. Vérifier qu'un membre ne peut pas supprimer une ressource appartenant à un autre membre.
7. Vérifier que le créateur peut la supprimer.
