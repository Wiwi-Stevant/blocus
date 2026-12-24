# Tests MVP des Classes

## 1. Comptes

Prépare au moins deux comptes Supabase authentifiés :

- Compte A : créateur de la classe.
- Compte B : membre invité.

## 2. SQL

1. Exécute `schema.sql`.
2. Exécute `classes.sql`.
3. Exécute les requêtes de `classes-smoke-test.sql`.
4. Ne remplace aucun texte `CLASS_UUID` : le nouveau fichier choisit automatiquement une première classe.
5. Si `auth.uid()` vaut NULL dans SQL Editor, ce test ne représente pas une session utilisateur réelle. Utilise l'application avec les vrais comptes pour tester les policies RLS.

## 3. Flux navigateur

Pour A :

- créer une classe ;
- vérifier que l'identifiant est affiché ;
- copier l'identifiant ;
- partager une synthèse avec notes/lien ;
- partager un quiz JSON ;
- démarrer le chrono ;
- vérifier que la synthèse et le quiz apparaissent.

Pour B :

- rejoindre avec l'identifiant ;
- vérifier que la classe apparaît ;
- vérifier que les ressources de A apparaissent ;
- ouvrir une synthèse ;
- ouvrir un quiz ;
- voir le chrono ;
- quitter la classe ;
- vérifier que la classe disparaît.

## 4. Permissions à vérifier

- B ne peut pas lire une classe dont il n'est pas membre.
- B peut supprimer sa propre ressource.
- B ne peut pas supprimer la ressource de A.
- A peut supprimer la ressource de B.
- A peut modifier/supprimer la classe.
- B ne peut pas modifier/supprimer la classe.
- B peut quitter la classe.
- A ne peut pas quitter une classe dont il est créateur.

## 5. Erreurs attendues

Si une opération échoue :

1. note la table appelée dans l'URL réseau ;
2. note le code HTTP ;
3. vérifie que l'UUID utilisateur est membre dans `class_members` ;
4. vérifie que `storage_path` reste null ;
5. vérifie les policies RLS actives dans Supabase.

Dans ce MVP simplifié, les synthèses partagées ne doivent pas copier de fichiers. Les 403 liés à Storage ne devraient donc plus être nécessaires pour le partage texte/liens.
