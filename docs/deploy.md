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
