# Migration de Blocus vers Supabase

## Ce qui change

- L'état Blocus (examens, disponibilités, activités, révisions, synthèses et quiz) reste dans un objet JSONB unique dans PostgreSQL. Cela permet de conserver la structure que le JavaScript utilise déjà et limite les modifications fonctionnelles.
- Les fichiers sont stockés séparément dans le bucket privé `blocus-files`.
- Les visiteurs se connectent automatiquement avec Supabase Auth en mode utilisateur anonyme. Ils voient et modifient tous le même état partagé.
- Une copie locale IndexedDB/localStorage est conservée comme secours, mais la source partagée est Supabase.

## Étape 1 — Créer Supabase

1. Crée un projet sur https://supabase.com/dashboard.
2. Dans Authentication > Sign In / Providers, active **Anonymous Sign-Ins**.
3. Dans Project Settings > API, copie l'URL du projet et la clé publishable (ou l'ancienne clé `anon` publique).
4. Dans le SQL Editor, exécute `schema.sql`.
5. Dans Database > Replication / Publications, vérifie que `public.app_state` est inclus dans `supabase_realtime` si l'instruction de publication SQL a signalé qu'il y était déjà.

## Étape 2 — Configurer le site

Dans `blocus/app.js`, remplace :

- `https://TON-PROJET.supabase.co` par l'URL de ton projet ;
- `COLLE-ICI-LA-CLE-PUBLISHABLE-OU-ANON` par la clé publique publishable/anon.

Cette clé publique est prévue pour le navigateur avec les politiques RLS. **Ne colle jamais la clé `service_role` dans `app.js`, dans Git ou dans le site.**

## Étape 3 — Importer les anciennes données

Le script d'import utilise la clé `service_role` uniquement sur ton PC, jamais dans le navigateur.

Prérequis : Node.js récent et npm.

```bash
cd migration
npm init -y
npm install @supabase/supabase-js
export SUPABASE_URL='https://TON-PROJET.supabase.co'
export SUPABASE_SERVICE_ROLE_KEY='TA_CLE_SERVICE_ROLE'
node import-firebase.mjs ../blocus-c15ff-default-rtdb-state-export.json
```

Conserve l'export Firebase original. Le script transfère les documents Base64 du JSON vers Storage, remplace ces contenus par `storagePath`, puis importe l'état commun dans `app_state`.

Le JSON fourni contient 29 synthèses. 28 ont un contenu `fileData` transférable. Une synthèse (« Questions d'examen Gestion des données II.pdf ») possède un `fileId` et un nom, mais pas de `fileData` dans cet export : le fichier ne peut pas être reconstitué à partir de ce JSON seul. Il faudra le récupérer depuis l'appareil qui l'a encore dans IndexedDB, ou le re-téléverser.

Le script écrit `import-report.json`. En cas d'échec d'un transfert de fichier, il arrête avant l'import de l'état SQL et indique les erreurs dans le rapport.

## Étape 4 — Déployer et vérifier

1. Déploie le dossier du site sur ton hébergeur statique (ou ton serveur).
2. Ouvre le site dans deux navigateurs/appareils différents.
3. Ajoute une modification de test dans l'un et vérifie qu'elle apparaît dans l'autre.
4. Ajoute, ouvre et télécharge un PDF de test.
5. Vérifie le tableau de bord Supabase (Database et Storage) avant de considérer la migration terminée.

## Limites et sécurité à connaître

- Les utilisateurs anonymes partagent volontairement les mêmes données et peuvent les modifier. Le mode anonyme évite un écran de connexion, mais ne constitue pas un contrôle d'accès privé : toute personne qui connaît l'adresse du site peut créer une session anonyme et modifier les données. Pour un groupe fermé, il faudra ajouter une authentification ou une protection supplémentaire.
- Le bucket est privé ; les téléchargements passent par la session Supabase.
- La sauvegarde en ligne est différée de 350 ms après une modification. Évite les modifications simultanées du même élément depuis plusieurs appareils : le modèle actuel synchronise l'état global et n'est pas un système collaboratif avec fusion champ par champ.
- Vérifie les quotas et conditions actuels de Supabase dans ton tableau de bord avant la mise en production.
