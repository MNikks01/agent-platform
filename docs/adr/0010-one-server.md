# 10. One server with Docker Compose

Status: proposed, 27 December 2026. The owner has not chosen where the platform runs.

**Decision.** Prepare for a single server: Caddy in front, and the API, the worker, the web app, Postgres
and Redis behind it, all from one Compose file. One shell script installs, updates, goes back, backs up,
restores and checks.

**Alternatives.** Kubernetes or a cloud provider's managed services would give more than one machine,
managed backups and a key service. They cost more every month and need someone to run them, and
nothing measured so far needs them: one API process served 200 people and 50 runs at once on a
laptop. A platform such as Render or Fly would be simpler still, but costs more for five
services and binds the setup to one provider.

**Consequences.** If the server fails, the platform is away until a new one is restored, and up to a day of
work is lost. An update interrupts the site for seconds. The secrets are in a file that only root can
read, not in a key service. Moving later is possible without changing the code: the images are the same,
and Postgres and Redis are only addresses in the settings.
