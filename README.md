# Ivanovich Subscription Manager V2.0

Application privée de gestion des abonnements numériques de Streaming by Ivanovich. Français, FCFA (XAF), fuseau initial `Africa/Douala`.

**Phase 6** · Gestion métier, rappels PostgreSQL, centre de notifications et PWA Web Push. Les tâches distantes et le Web Push nécessitent une configuration et une activation explicites.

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
- [Phase 3 : clients, catalogue et abonnements](docs/gestion.md)
- [Phase 4 : paiements, renouvellements et dépenses](docs/finances.md)
- [Rappels automatiques et Cron](docs/rappels.md)
- [Validation distante et première connexion](docs/validation-distante.md)
- [Phase 6 : PWA, Web Push et activation du Cron](docs/web-push.md)
- [Phase 7 : WhatsApp, calendrier et statistiques](docs/phase-7.md)
