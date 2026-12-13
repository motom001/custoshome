# Run CustosHome with Docker

**English** · [Deutsch](deploy.de.md)

CustosHome runs as one container next to a [socket proxy](https://github.com/Tecnativa/docker-socket-proxy). CustosHome never gets the Docker socket: it asks the proxy, and the proxy answers only the read-only parts of the Docker API that are switched on. Your reverse proxy (Nginx Proxy Manager, Caddy, Traefik …) gives it an https address, which claude.ai needs.

## Steps

1. Copy [`docker-compose.yml`](../docker-compose.yml) to your server.
2. Point a host name of your reverse proxy at `127.0.0.1:3000` of that server, with https.
3. Start it with that address and the admin's mail address (made-up values here):

   ```sh
   PUBLIC_URL=https://custoshome.example.org ADMIN_EMAIL=admin@example.org docker compose up -d
   ```

4. On the first start the log shows a link to set the admin password, once, valid 7 days:

   ```sh
   docker compose logs custoshome
   ```

5. In claude.ai add a custom connector with the address `https://custoshome.example.org/mcp` and sign in. A new connection may only read.

## Connect Docker

1. Sign in at `https://custoshome.example.org/workbench` and open **Systems**.
2. Install the package `docker`. Until the catalogue of [custoshome-registry](https://github.com/motom001/custoshome-registry) is signed and published, use **Upload a package file** with an archive built there (`npx basis-registry catalogue` writes `site/archives/docker-<version>.zip`). The preview lists what its code may do; install after confirming.
3. Under **Settings** of the package enter the socket proxy, `http://docker-proxy:2375`, and confirm the address.
4. Claude now sees `docker_containers_list`, `docker_containers_inspect`, `docker_containers_logs`, `docker_images_list` and `docker_system_info`, all reading. Who may use them is set under **Rights**.

## Without the socket proxy

If you would rather not run the socket proxy, [`docker-compose.socket.yml`](../docker-compose.socket.yml) mounts the Docker socket into CustosHome itself. CustosHome then passes on only a fixed list of reading requests (GET of containers, their logs and stats without streaming, images, volumes, networks, info and version) at `http://127.0.0.1:2375` inside its container, and refuses everything else before it reaches the socket.

```sh
DOCKER_GID=$(stat -c %g /var/run/docker.sock) \
PUBLIC_URL=https://custoshome.example.org ADMIN_EMAIL=admin@example.org \
docker compose -f docker-compose.socket.yml up -d
```

In the docker package enter `http://127.0.0.1:2375` instead of `http://docker-proxy:2375`.

**Be clear about what this means.** `:ro` on the socket does not make the Docker API read-only: whoever can open the socket can start a container with the host's disk mounted, which is root on the host. In this setup the reading list of CustosHome is the only guard; a mistake in CustosHome would be root on your server or NAS. With the socket proxy a second program has to fail as well. The proxy setup stays the recommended one; both can be combined (proxy, and CustosHome's list in front of it).

## Connect Home Assistant

1. In Home Assistant add the integration **Model Context Protocol Server** and choose its tools. Create a long-lived access token (profile, Security), best for an own user with only the rights the assistant needs.
2. In CustosHome install the package `home_assistant` (as for Docker), and enter under **Settings** the address that CustosHome reaches Home Assistant at, for example `http://192.168.1.20:8123` (inside Docker an IP address works better than `homeassistant.local`), and the token. The token is stored sealed.
3. CustosHome connects and offers Home Assistant's tools as `home_assistant.<group>.<tool>`. Reading tools are open to a new connection; switching and changing tools stay hidden until you allow them under **Rights**, and then each call asks for your confirmation. The status tool `custoshome_gateway_status` tells whether the connection stands.

## What the compose file does

| Setting                                           | Why                                                                    |
| ------------------------------------------------- | ---------------------------------------------------------------------- |
| `docker-proxy` with `POST: 0`                     | the Docker API only for reading: containers, images, networks, volumes |
| network `docker` is `internal`                    | only CustosHome reaches the proxy, and the proxy reaches nothing else  |
| port `127.0.0.1:3000`                             | only the reverse proxy on this server reaches CustosHome               |
| `read_only`, `cap_drop: [ALL]`, no new privileges | the container cannot change itself; data lives only in the volume      |
| volume `custoshome-data`                          | database and server key; back it up                                    |

## Emergency access

If nobody can sign in any more, write `EMERGENCY_ACCESS` into the file `RESCUE` in the data volume; a one-time link then appears in that file.

```sh
docker compose exec custoshome sh -c 'echo EMERGENCY_ACCESS > /data/RESCUE'
```
