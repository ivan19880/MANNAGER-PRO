# Ivanovich Subscription Manager V2.0

Application privée de gestion des abonnements numériques de Streaming by Ivanovich. Français, FCFA (XAF), fuseau initial `Africa/Douala`.

**Phase 2** · Socle local, migration PostgreSQL et accès administrateur Supabase. Sans configuration Supabase, l’application affiche l’interface locale de la phase 1. La saisie des abonnements et les notifications seront activées par les modules suivants.

## Démarrage local

Installer Node.js 24, puis exécuter dans ce dépôt :

```sh
npm ci
npm run dev
```

## Vérifications

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run cloudflare:check
```

`cloudflare:check` demande à Wrangler de préparer un déploiement local à blanc. GitHub Actions vérifie le code à chaque push et demande de fusion.

- [Architecture et plan de validation](docs/architecture.md)
- [Audit V1 et stratégie d’import](docs/v1.md)
- [Préparation de Supabase, Cloudflare et Web Push](docs/deploiement.md)
- [Phase 2 : configuration Supabase et premier administrateur](docs/supabase.md)
