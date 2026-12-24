# MVP comptes Blocus avec Supabase

## 1. Activer l'authentification

Dans Supabase Dashboard :

1. Authentication > Providers : active Email.
2. Désactive les inscriptions anonyme si elles ne sont pas utilisées.
3. Authentication > URL Configuration : ajoute l'URL locale ou publique du site dans les URL autorisées.
4. Pour la réinitialisation du mot de passe, configure un Site URL et une URL de redirection vers `blocus/index.html`.
5. Active la confirmation e-mail si tu veux une inscription vérifiée. En développement local, tu peux la désactiver temporairement pour tester plus vite.

## 2. Créer les tables

Ouvre SQL Editor et exécute `schema.sql`.

Cette migration crée :

- `profiles`, lié à `auth.users` ;
- `user_app_state`, une ligne JSONB privée par utilisateur ;
- les politiques RLS correspondantes ;
- les politiques Storage privées par dossier utilisateur ;
- la publication Realtime de `user_app_state`.

## 3. Vérifier la configuration du frontend

`blocus/app.js` contient déjà l'URL et la clé publique du projet. Ne remplace jamais ces paramètres par la clé `service_role`.

Dans Authentication > API, vérifie que ces valeurs correspondent au projet utilisé.

## 4. Tester

1. Déploie le dossier sur HTTPS (ou utilise localhost).
2. Ouvre `blocus/index.html`.
3. Clique sur Compte.
4. Crée un compte, confirme l'e-mail si nécessaire, puis reconnecte-toi.
5. Modifie un examen ou crée un quiz.
6. Ouvre le site dans une navigation privée avec un autre compte : les données ne doivent pas être visibles.
7. Dans Supabase, vérifie que `user_app_state` contient une ligne par utilisateur et que les politiques RLS bloquent les autres utilisateurs.

## 5. Migrer les anciennes données locales

La première ouverture avec un compte ne migre pas automatiquement les données locales vers Supabase. C'est volontaire : une migration automatique pourrait écraser des données.

Pour migrer :

1. Sauvegarde les données locales depuis un ancien navigateur avec le bouton Sauvegarder.
2. Connecte-toi au nouveau compte.
3. Utilise Restaurer pour importer la sauvegarde.
4. Vérifie puis laisse la synchronisation enregistrer le JSON dans `user_app_state`.

Les anciens états `app_state` partagés ne doivent pas être utilisés comme source d'un nouveau compte sans avoir vérifié qu'ils ne contiennent pas de données privées.

## 6. Export sélectif

Le bouton Sauvegarder ouvre une sélection d'éléments à exporter.

Format actuel :

```json
{
  "format": "blocus-share",
  "version": 1,
  "title": "Partage Blocus",
  "createdAt": "...",
  "exams": [],
  "quizzes": []
}
```

Restaurer importe ce format en ajoutant les éléments sélectionnés à l'état du compte.

Les fichiers Storage ne sont pas inclus dans ce format. Les synthèses contenant un fichier seront donc exportées sans chemin privé; réexporter ou ajouter le fichier directement est nécessaire pour partager ce fichier.

## 7. Storage

Les nouveaux téléversements doivent commencer par `<user_id>/...`.
Les anciennes synthèses utilisant `syntheses/<id>/...` ne correspondent pas aux nouvelles politiques RLS et peuvent devenir illisibles. Elles devront être migrées ou re-téléversées.

## 8. Ce que je ne peux pas faire depuis ce dépôt

- Cliquer sur Supabase Dashboard à ta place.
- Créer/configurer ton projet ou tes fournisseurs d'identité.
- Activer ou désactiver la confirmation e-mail.
- Ajouter un domaine DNS/HTTPS ou déployer l'hébergeur.
- Tester les politiques RLS avec des comptes réels.

Après avoir exécuté `schema.sql`, si une requête indique que `user_app_state` n'existe pas ou que RLS bloque une opération, vérifie que l'exécution SQL a terminé sans erreur et que l'utilisateur est bien authentifié.

## Sécurité

- Ne jamais placer la clé `service_role` dans `app.js` ou Git.
- Garde les HTML importés hors du contexte actif ou utilise une iframe sandbox d'origine isolée.
- Les URLs externes doivent rester `http/https` et être ouvertes avec `noopener,noreferrer`.
- Ajoute une CSP adaptée avant mise en production.
- Les politiques RLS doivent être testées avec au moins deux comptes.
