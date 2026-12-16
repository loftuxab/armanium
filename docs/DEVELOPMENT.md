# Development stack: build and run

How to build Armanium and run it locally together with an Alfresco repository. All commands run
from the repository root. The client itself (commands, behaviour, tests) is described in
[`client-next/README.md`](../client-next/README.md).

The stack comes from a Gradle-based template for building **Alfresco Community** customizations and running
them in Docker. It contains two customization projects — one for the **repository** and
one for **Share** — that build **AMP** files, plus optional projects that bake those AMPs
into Docker images on top of the official Alfresco base images.

Built on the [Xenit](https://github.com/xenit-eu) plugins:
- `eu.xenit.alfresco` + `eu.xenit.amp` — build AMPs.
- `eu.xenit.docker-alfresco` — build Alfresco/Share Docker images with AMPs (and any other
  AMP / Dynamic Extension / Simple Module you pull in from Maven) applied.

Target stack: **ACS Community 26.1.0** (all versions are configurable — see below).

---

## Layout

```
gradle.properties        ← SINGLE source of truth: all versions, image names, coordinates
settings.gradle          ← subprojects + plugin versions (read from gradle.properties)
build.gradle             ← Java 17 toolchain + docker convenience tasks

repository/              ← repository customization  → build/dist/*.amp   (sample content model)
share/                   ← Share customization       → build/dist/*.amp   (sample form config + Surf ext)
repository-docker/       ← builds loftux/alfresco-repository:<tag> from the repo AMP
share-docker/            ← builds loftux/alfresco-share:<tag>      from the share AMP
client-next/             ← React + Vite web client; Dockerfile builds loftux/armanium:<tag> (nginx)

docker/
  docker-compose.yml     ← full dev stack (uses the custom images for alfresco, share + client)
  .env                   ← generated from gradle.properties by `generateComposeEnv`
  .env.example           ← committed defaults (copy to .env to run compose without Gradle)
  run/                   ← standalone `docker run` scripts (individual containers)
```

## Prerequisites

- **JDK 17** (the build pins a Java 17 toolchain).
- **Docker** (Docker Desktop, Colima, Rancher Desktop, …) and **docker-compose**.
- The Gradle **wrapper pins Gradle 8.14** — the Xenit SDK plugins are not yet Gradle 9
  compatible, so always build with `./gradlew`, not a system Gradle 9.
- ~8 GB RAM free for the full stack. The ACS 26 images are multi-arch, so they run natively on
  both Apple Silicon (arm64) and x86_64 — no platform pin is set. If you need to force an
  architecture (e.g. to reproduce a prod amd64 issue), add `platform: linux/amd64` to a service.

---

## Central configuration

Everything you'd normally need to bump lives in [`gradle.properties`](../gradle.properties):
plugin versions, the Alfresco image tags, the support-service image tags, the base images,
the **custom image names**, and the Maven coordinates. Change a value there and it flows to:

- the Gradle build (subprojects read these as project properties), and
- docker-compose / the run scripts, via the generated `docker/.env`:

```bash
./gradlew generateComposeEnv     # re-render docker/.env after editing gradle.properties
```

> **Image tag vs WAR version.** The Docker images are tagged 3-part (`26.1.0`) but the Maven
> WARs are 4-part (`26.1.0.61`). The lean image build overlays the AMP onto the WAR already in
> the base image, so `alfrescoWarVersion` / `shareWarVersion` **must match the WAR inside the
> image**. After changing the image tag, check the bundled version with:
> ```bash
> docker run --rm --entrypoint sh alfresco/alfresco-content-repository-community:26.1.0 \
>   -c 'ls /usr/local/tomcat/alfresco-mmt/'      # -> alfresco-mmt-26.1.0.61.jar
> ```

---

## Build the AMPs (default output)

```bash
./gradlew build
# -> repository/build/dist/repository-*.amp
# -> share/build/dist/share-*.amp
```

## Build the Docker images (optional)

```bash
./gradlew buildImages
# -> loftux/alfresco-repository:local
# -> loftux/alfresco-share:local
# -> loftux/armanium:local
# or individually:
./gradlew :repository-docker:buildDockerImage
./gradlew :share-docker:buildDockerImage
./gradlew buildClientImage
```

The web client image (`client-next/Dockerfile`) builds the React app with Node and serves it with
nginx, which also reverse-proxies `/repository` (under `BASE_PATH`) to the repository's `/alfresco`. Container settings:
`ALFRESCO_UPSTREAM` (default `alfresco:8080`) and `BASE_PATH` (default `/`, e.g. `/client/`).
Customers mount their own `app.config.json` / `theme.css` over the defaults in
`/usr/share/nginx/html/`.

The Docker daemon endpoint is auto-detected from your active `docker context` (override with
`-PdockerHost=...` or `$DOCKER_HOST`).

---

## Run the stack

### Option A — docker-compose

```bash
./gradlew composeUp        # = generateComposeEnv + docker-compose up -d (whole stack)
# or directly:
docker-compose --env-file docker/.env -f docker/docker-compose.yml up -d
```

Start only selected services (e.g. just the back-end while you work on the repo):

```bash
docker-compose --env-file docker/.env -f docker/docker-compose.yml up -d postgres solr6 activemq transform-core-aio
```

Endpoints (login `admin` / `admin`):

| Service | URL |
|---|---|
| Repository | http://localhost:8080/alfresco |
| Share | http://localhost:8081/share |
| Web client | http://localhost:8082 |
| Solr admin | http://localhost:8083/solr |
| ActiveMQ console | http://localhost:8161 |

Tear down: `./gradlew composeDown` (or `docker-compose ... down`).

### Option B — individual containers (`docker run`)

```bash
docker/run/up.sh             # network + all containers, in order
docker/run/run-repository.sh # (re)start just the repository
docker/run/run-share.sh      # (re)start just Share
docker/run/run-client.sh     # (re)start just the web client
docker/run/down.sh           # remove all containers + network
```

---

## Reload changed code into ONE container (no full-stack restart)

This is the core dev loop. After editing code in `repository/` or `share/`, rebuild that one
image and recreate **only** its container — Postgres, Solr, ActiveMQ and Transform keep
running:

```bash
./gradlew reloadRepository   # rebuild repo image, recreate ONLY the alfresco container
./gradlew reloadShare        # rebuild share image, recreate ONLY the share container
./gradlew reloadClient       # rebuild client image, recreate ONLY the client container
```

Equivalent manual steps:

```bash
./gradlew :repository-docker:buildDockerImage
docker-compose --env-file docker/.env -f docker/docker-compose.yml up -d --no-deps --force-recreate alfresco
```

For the standalone (`docker run`) workflow use `docker/run/reload-repository.sh` /
`reload-share.sh` / `reload-client.sh`, which rebuild the image and recreate only that one container.

---

## Online editing (OnlyOffice), optional

The client's "Edit online" needs the OnlyOffice plugin in the repository and a document server. Neither is
shipped with this project, and the plugin is not in any public artifact repository, so the local stack leaves
both out unless you turn them on:

1. Build the plugin from https://github.com/ONLYOFFICE/onlyoffice-alfresco (version `onlyOfficeVersion` in
   `gradle.properties`) and install it into your local Maven repository (`~/.m2`), following that project's own
   build instructions. The artifacts used are `com.onlyoffice.alfresco:onlyoffice-integration-platform-jar` and
   `com.onlyoffice.alfresco:onlyoffice-integration-share-jar`.
2. Set `onlyOfficeEnabled=true`, either per command (`-PonlyOfficeEnabled=true`) or once in
   `~/.gradle/gradle.properties`. The repository and Share images then include the plugin, and the generated
   `docker/.env` gets `COMPOSE_PROFILES=onlyoffice`, which starts the `onlyoffice` document server
   (http://localhost:8088).
3. `./gradlew composeUp` (or `reloadRepository` and `reloadShare` on a running stack).
4. As an administrator open http://localhost:8080/alfresco/s/onlyoffice/onlyoffice-config and set: the document
   server address as the browser reaches it, the address the repository uses to reach it (`http://onlyoffice`),
   the repository address the document server uses (`http://alfresco:8080/alfresco`), and the JWT secret from
   `docker/docker-compose.yml`.

The client side is always built in; it is switched with `onlineEdit.enabled` in `app.config.json` (on in
`docker/client/app.config.json`). Without the plugin the action is simply not offered.
See `client-next/README.md`, "Online editing".

## What the samples do

- **`repository/`** defines a `loftux:classified` aspect (a `Classification` list property and a
  `Review date`) in `loftuxContentModel.xml`, registered via a bootstrap Spring context. After
  deploy it's available in the repository data dictionary.
- **`share/`** adds `share-config-custom.xml` that makes the aspect selectable in the Document
  Library and shows its properties on the content form, plus a minimal Surf extension module and
  a sample web resource.

Replace these with your own model/config. Module metadata (id/title/description) lives in
[gradle.properties](../gradle.properties); `module.version` is taken from the project `version`.
The Share config is token-filtered at build time, so `@project.version@` in
`loftux-extension.xml` becomes the project version in the built AMP.

---

## Notes / caveats

- **Gradle 8.14** is pinned in the wrapper because the Xenit SDK (v1.2.0) uses APIs removed in
  Gradle 9. Use `./gradlew`.
- **Stray empty webapp.** The docker-alfresco plugin runs both the alfresco and share WAR
  pipelines per project, so the repository image contains an empty `/webapps/share` and the
  Share image an empty `/webapps/alfresco`. They are never routed to and are harmless.
- **Architecture.** ACS 26 images are multi-arch; the build produces host-native images (arm64
  on Apple Silicon, amd64 on x86_64) and the compose stack runs them natively — no emulation.
- A small `*-test.amp` is also produced next to each main AMP (from the test source set); the
  Docker projects consume only the main `amp` artifact.

## Verification (end-to-end)

1. `./gradlew build` → AMPs exist under `*/build/dist/`.
2. `./gradlew buildImages` → `docker images` shows `loftux/alfresco-repository:local`,
   `loftux/alfresco-share:local` and `loftux/armanium:local`.
3. `./gradlew composeUp`, wait a few minutes, open http://localhost:8080/alfresco,
   http://localhost:8081/share and http://localhost:8082 (the web client) (admin/admin); the
   sample aspect appears in Share's content form.
4. Edit a file under `repository/`, run `./gradlew reloadRepository`, and confirm with
   `docker ps` that only the `alfresco` container was recreated.
