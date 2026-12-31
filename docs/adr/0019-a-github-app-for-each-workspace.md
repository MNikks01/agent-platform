# 19. Each workspace brings its own GitHub App

Status: accepted, 30 December 2026.

**Context.** Software Engineering and Architecture Review could only open public repositories. Private ones need a right
that a workspace gives and can take back.

**Decision.** A workspace connects a GitHub App of its own, as it connects its other systems
([ADR 9](0009-connections-to-customer-systems.md)): the App ID, the installation ID and the private key, stored encrypted.

- The private key signs, and never leaves the API and the worker.
- For every fetch the worker asks GitHub for a key that reads the contents of one repository, whatever else the App may
  do. It checks that the key is for the owner that was named, because GitHub is asked by the name of the repository alone.
- Git in the sandbox gets that key in the environment of one script. The key is revoked as soon as the fetch is over,
  before anything of the repository is installed or run.
- Without a connection, or for a repository that it does not cover, everything works as before for public repositories.

**Alternatives.** One App for the whole platform is more comfortable to install. But then GitHub sends the number of an
installation through the browser, where anybody can write another one. Each installation would have to be proven with a
second sign-in, and one stolen key would open the repositories of all customers. Personal access tokens belong to a
person and live long. Downloading an archive on the worker would keep the key out of the sandbox, but a review needs
the history to find where a branch split off.

**Consequences.** Somebody has to make an App once for each workspace. Everybody who may start runs there can have its
repositories read, whatever their own rights on GitHub are. The provider of the sandbox sees a key that has already ended, and the
code itself, as before. An older version of the platform cannot read the new kind of connection: after a rollback the other
connections of that workspace fail too, until this one is removed.
