# Run CustosHome with Docker

**English** · [Deutsch](deploy.de.md)

CustosHome runs as one container. It gets the Docker socket mounted and passes on only a fixed list of reading requests (see [Docker socket](#docker-socket)). Your reverse proxy (Nginx Proxy Manager, Caddy, Traefik …) gives it an https address, which claude.ai needs.

## Steps

1. Copy [`docker-compose.yml`](../docker-compose.yml) to your server.
2. Point a host name of your reverse proxy at `127.0.0.1:3000` of that server, with https.
3. Start it. Nothing needs to be set:

   ```sh
   docker compose up -d
   ```

4. Open CustosHome in the browser right away and set it up: through your reverse proxy (`https://custoshome.example.org`) or on the server itself. The assistant asks for the language, your own account with its password, and the public address (filled in with the address you opened it at), and signs you in at the end. Whoever opens a fresh CustosHome first sets it up and becomes its admin; then the assistant is closed for good.

   ![The setup assistant](screenshots/setup-de.png)

5. In claude.ai add a custom connector with the address `https://custoshome.example.org/mcp` and sign in. A new connection may do nothing yet; you allow it under **Rights**.

## Connect Docker

1. Sign in at `https://custoshome.example.org/workbench` and open **Packages**.
2. Install the package `docker`. Until the catalogue of [custoshome-registry](https://github.com/motom001/custoshome-registry) is signed and published, use **Upload a package file** with an archive built there (`npx basis-registry catalogue` writes `site/archives/docker-<version>.zip`). The preview lists what its code may do; install after confirming.
3. There is nothing to enter: the package finds the Docker socket of the CustosHome container by itself. Only for Docker on another host enter its address under **Settings**.
4. Allow Claude to read the package under **Rights**. Then it sees its tools (containers, their logs and resources, compose stacks, images, volumes, networks, system), all reading; [removing unused images](#remove-unused-images) is locked until you allow it.

## Docker socket

CustosHome passes on only a fixed list of reading requests to the socket (GET of containers, their logs and stats without streaming, images, volumes, networks, info and version), one that [removes an unused image](#remove-unused-images), and the five steps to [update a container](#update-a-container), and refuses everything else before it reaches the socket. Inside the container this list answers at `http://127.0.0.1:2375`; the docker package uses it when its address is empty.

**Be clear about what this means.** `:ro` on the socket does not make the Docker API read-only: whoever can open the socket can start a container with the host's disk mounted, which is root on the host. The reading list of CustosHome is the guard; a mistake in CustosHome would be root on your server or NAS.

The container starts as root only to give its unprivileged user the group that owns the socket, read from the socket itself; then it drops root for good, before CustosHome runs. That is why the compose file allows `SETUID`, `SETGID` and `CHOWN` (see [Data folder](#data-folder)) and nothing else. Without Docker in CustosHome, leave out the socket line.

### Remove unused images

Old images fill the disk. The docker package (from 0.7.1) can remove them. You decide that in one place, under **Rights**: the tool `docker.images.remove` is locked for every AI assistant and API key until you allow **delete**, in its own row or for the whole package. That also holds for a locked tool which a later update of the package brings: where the package is allowed, it is open at once. Set to ask, it shows each image with name, age and size first and removes only the list you confirm.

For this CustosHome passes one changing request to Docker: remove a single image by its full id. It refuses an image that a container uses, running or stopped, and never forces anything. The request passes only from the docker package: its address carries a secret that is new with every start, so other programs that reach port 2375 (with `network_mode: host`) can only read.

A removed image can usually be pulled again; one you built yourself or an old version without a name may be gone for good.

### Update a container

For programs such as DomusVigil CustosHome offers five narrow steps, each a tool of the docker package (from 0.9.0) with a right of its own, all locked until you allow them under **Rights**. Set them to ask, and each step waits for your yes.

- **Pull an image:** only another version of the image the container already uses.
- **Move the container to it:** ports, volumes, networks, variables and everything else stay as they are. The old container is stopped and kept as `<name>-custoshome-old`. If the new one does not start, CustosHome goes back by itself.
- **Bring the old container back**, or **remove the kept one**; its volumes always stay.
- **State:** what runs, what is done, what failed, and which old containers are kept. This one only reads.

Order, backup and checking whether the new version works lie with whoever calls. Mind this:

- **Data does not go back.** Old and new container use the same volumes. If the new version changed a database, the old one may no longer read it. Back up first.
- **The compose file does not change.** If it names a fixed version, the next `docker compose up` goes back to it: change the version there too. That command also removes the kept old container.
- You decide which container is updated. Only what cannot work is refused: CustosHome itself, containers started with `--rm`, those of a Swarm service, and one whose network another container uses.
- If CustosHome restarts in the middle of a step, it brings the old container back at the start.

Nobody can name another image or another setting: CustosHome takes them from the container that runs. Whoever may choose those is root on the host. Like removing an image, these steps pass only from the docker package.

## Connect Home Assistant

1. In Home Assistant add the integration **Model Context Protocol Server** and choose its tools. Create a long-lived access token (profile, Security), best for an own user with only the rights the assistant needs.
2. In CustosHome install the package `home_assistant` (as for Docker), and enter under **Settings** the address that CustosHome reaches Home Assistant at, for example `http://192.168.1.20:8123` (inside Docker an IP address works better than `homeassistant.local`), and the token. The token is stored sealed.
3. CustosHome connects and offers Home Assistant's tools as `home_assistant.<group>.<tool>`. Reading tools are open to a newly connected assistant; switching and changing tools stay hidden until you allow them under **Rights**, and then each call asks for your confirmation. The status tool `custoshome_gateway_status` tells whether the connection stands.

## My area and the Workbench

**My area** is for everyone with an account: **Approvals** shows what waits for your yes, **My calls** what your AI assistants did in your name, what you called yourself, and what the API keys did that you are responsible or answer for. Each person sees only these there, an admin too. In the **Workbench** CustosHome is set up; only those who manage something see it, and there **Calls** lists the calls of everyone. Without the Workbench you land in My area after signing in.

![My area with the calls of a person](screenshots/my-area-calls-de.png)

**Passkeys.** Under **My account → Security → Passkeys** everyone adds their own and then signs in with fingerprint, face or device PIN. A passkey belongs to the public https address of CustosHome (`CUSTOSHOME_PUBLIC_URL`) and works only there.

**Sign-in protection.** In the Workbench under **Sign-in protection** you set how many failed tries lock a sign-in and for how long, which addresses are never locked, and whom a second factor or a passkey is required of. Locked sign-ins stand there too, with **Unlock**. Signing in through a provider of your own (OpenID Connect, for example Authentik or Keycloak) is set up there as well; the page names the address to enter at the provider. Until then it is off.

## Approvals and notifications

What an AI assistant may change only after asking waits until you say yes yourself. The assistant gets no code to confirm with. They stand in **My area** under **Approvals** (`/approvals`): the list in the middle, the chosen request beside it. The page starts with the filter **Open**, so it shows only what waits; that always stands first, whatever filter is chosen; on a phone arrows lead from one request to the next. While you are in the Workbench, the number beside **My area** says how many wait. After a no the page asks whether that is enough. **Lock the access** stops this assistant with all its chats, plans, releases and waiting requests at once; it stays connected, and you unlock it on the same page. **Maintenance mode** (admins only) turns away every AI assistant and API key and signs everyone else out until you end it, on the same page or under **Workbench → Maintenance mode**. With the other filters, below stands what runs without asking for now, and what you allowed or denied in the last three days, on which device, and what ran out. The filters show only what is allowed, denied, failed or has run out, and you can filter by chat and search. **Failed** means that you allowed it but it did not work. On each request you see what the assistant did with it. A mark says what happened in the same chat within 24 hours: red when you denied something, yellow for the first request or without a chat, green for a known chat. It is only a hint, since the chat is matched by the name the assistant gives. Each request says which assistant and chat asks, what for, and which rights it needs, as an excerpt of the table under **Rights**. The chat and the purpose of a plan are the words of the assistant and not checked. You have 10 minutes. When the assistant repeats the same change many times, open **Stop asking every time …** on the request and choose **Allow all of this kind for 15 min**: then the same action of the same tool on the same system runs without asking for this assistant, also when it deletes. Another action, another sort of entry or another assistant is asked as before. There, under **Allow more in …**, you release a whole system for 15 or 60 minutes; before deleting you are still asked every time. For a script that runs at night, an admin chooses **Always allow without asking** there: it changes **Rights** for this one assistant or API key and this one tool, needs a fresh sign-in, and stays until you take it back under **Rights → Last changes**. After you allowed the same three times, the button stands directly on the request. It is not offered for deleting. What runs without asking stands in the same list; open it to see which changes ran through it, and to end it. While a plan waits or runs, neither is offered. One you gave before goes on for calls outside a plan, never for what departs from one.

**Plans.** For several changes the assistant hands in a plan first. Your yes allows its actions, for example "areas: change, delete", in any order, as often as needed and for any entry, also when they delete. Reading in the same systems is part of it, except reading you set to ask: the plan has to name that. Another action, such as lights instead of areas, or a further right waits for you as "Not in the plan you allowed"; if you deny it, the plan ends. CustosHome cannot tell whether the assistant picked the right entry, so read the planned steps before you allow deleting. Each chat has its own plan, and several can run at the same time. They stand under **Approvals**, where you can end them. A plan ends by itself 15 minutes after its last call, at the latest after two hours. A second change within 10 minutes without a plan goes back to the assistant once before you are asked; a single change stays a single request. Where a step says "Still open", the assistant fills in those details later, for example the answers of a setup.

**Who asks.** Below the connection, which CustosHome checked, a request shows what the assistant says about itself: its chat or topic, why it wants this, and the program (user agent) the call came with. The assistant is asked for chat and reason, not forced; without them the request says "not given". Nobody checks these words, and they can be made up: take them as help to place a request, never as proof. A release always covers the whole connection, so all its chats.

**API keys.** An admin makes them under **Workbench → API keys**, for a script or a program that works alone. A key belongs to CustosHome, not to a person: only its own column under **Rights** counts, so "without asking" means it. One person is responsible; whoever stands under **Questions go to** gets the notification, and the first answer decides. A key never gets into the Workbench, the accounts or other keys. It can be renewed (the old secret works for 24 more hours), paused and revoked; when its person is locked or deleted, it goes to the admin who does that. "Ask" means the same over every interface: a call of the REST API (`/rest/v1`) with an API key waits for a yes on the same page, for reading as for changes. It gets no code to confirm with. The call waits up to 40 seconds, then it answers 202 with `status: "waiting"`; the same call sent again goes on waiting, and after your yes it runs. After a no it answers 403. A new key may do nothing; under **Rights** you set each tool per key, or copy the rights of another one on its page. A change that is locked until you allow it, such as removing an image or updating a container, stays locked for a key too until you allow it: in the row of that tool, or for its whole group, connection or package. A single call of a key names no chat. After a no you can lock it on the same page like an assistant.

**Plans of a program.** A program with an API key hands in a plan too, for example for the update of a container: pull the image, move the container, and then either bring the old one back or remove it. You say yes once, before anything starts. Unlike the plan of an assistant it allows exactly the calls you see, each with exactly these inputs, also more than once: another container or another version asks you again, and if you deny that, the plan ends. A step can say when it comes, such as "only if the new version does not run"; like the purpose, these are the words of the program, and nobody checks them. Only the key that handed in a plan can use it. Changing a text file stays out of plans and is asked by itself.

For whoever writes such a program:

| Call                                         | What it does                                                                                                                              |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /rest/v1/custoshome/plan/propose`      | hands in `purpose` and `steps` (`tool`, `input`, `when`); `tool` is the `x-rights` of the OpenAPI description, and `open` is not possible |
| `GET /rest/v1/custoshome/plan/status?plan=…` | waits for the answer, later says until when the plan is open                                                                              |
| `POST /rest/v1/custoshome/plan/done`         | closes the plan (`plan`)                                                                                                                  |
| any call with the header `Plan: plan_…`      | belongs to the plan; reading too, which makes it last longer                                                                              |

`data` holds `plan`, `state` and `until`. While you have not answered, the program gets 202, after a no 403 with `code: "person"`. A plan that is unknown or over answers 409 with `code: "plan-over"`, a call before your answer 409 with `code: "plan-waiting"`, and a plan that cannot be handed in like this 400 with `code: "input"`. A plan ends 15 minutes after its last call, at the latest after two hours.

**Files.** An assistant can hand a file to a system, for example the ZIP of a page to DomusPagina. It gets an address of CustosHome that nobody can guess, good for 10 minutes and for several files. Nothing is passed on yet: the request shows the name and size of the file, and only after your yes CustosHome sends it to the system. Every file is asked on its own, a release for minutes does not cover it. CustosHome removes a file once it was passed on, at the latest after an hour or with a restart.

- The environment of the chat must be allowed to reach the address of CustosHome, like any other address on the internet. If it is not, the assistant asks without a file, and you drop the file into the request yourself.
- Your reverse proxy must pass on the path `/upload/`, as `/mcp`, and allow files of this size (nginx: `client_max_body_size`).

**Files on a server.** With the packages `sftp`, `nfs`, `webdav` and `ftp` (FTPS too) an assistant lists, stores and gets files on a NAS or server, only below the start folder you name. Storing works as above. To download a file it gets an address too (`/download/`), good for 10 minutes and for this one file; whoever has the address can get the file. Listing, reading and downloading run without asking unless you set reading to ask under **Rights**; storing, replacing, moving and deleting are rights of their own.

- An SFTP server is recognised by its key: CustosHome remembers the first one and refuses another. FTPS and `https` need a certificate of a public authority, or its fingerprint in the settings; "Test connection" names it.
- **Change a text file:** the tool `edit` replaces exact places, for example the version in a compose file, for assistants and for programs with an API key. The request shows you the changed lines and is asked every time; no plan and no release covers it. If the file changed since it was read, nothing happens. Passwords show as `(hidden)` when a file is read, and neither what is read nor what changes stands in the log of calls. Owner and access rights stay; over WebDAV the server decides that.
- `edit` is a right of its own and closed until you open it under **Rights**. **Whoever may change compose files controls the whole server.** For that, add a connection of its own whose start folder is only the folder of the compose files, open `edit` only for the one key or assistant that needs it, and leave it at asking.
- NFS (version 3) has no password and no encryption: the server trusts the address of CustosHome and the numbers of user and group. With `network_mode: host`, CustosHome cannot use a port below 1024; then the share must allow others ("insecure" on Linux, "allow connections from non-privileged ports" on many NAS).
- FTP and `http` are not encrypted: password and files can be read along on the way. Use them only where nothing else works.
- Downloads need `/download/` to pass your reverse proxy, as `/upload/` does.

**Notifications.** Open **My account → Notifications** on each device and switch them on there; "Send a test" shows whether they arrive. On an iPhone or iPad (iOS 16.4 or newer) first open CustosHome in Safari, choose **Share → Add to Home Screen**, open it from the new icon and sign in there. Tapping a notification opens the request.

- CustosHome sends them, encrypted, through the push service of the browser maker (Apple, Google, Mozilla or Microsoft), so the container needs a way out to the internet. That service cannot read the text.
- To answer away from home, the web interface has to be reachable there. If your reverse proxy keeps it closed from outside, the notification still arrives, but you can answer only at home or through your VPN. CustosHome itself answers every address: which way leads in from outside is up to your reverse proxy.

## Find devices in the home network

The package **Network discovery** (`network_discovery`) finds devices that announce themselves over mDNS (Bonjour) and SSDP (UPnP): Hue bridges, Chromecasts, printers, SAT>IP servers, the router. Multicast does not leave a Docker bridge network, so in the default setup it hears nothing. To use it, run CustosHome in the network of the host: in `docker-compose.yml` delete `ports`, uncomment `network_mode: host` and set `CUSTOSHOME_HOST=127.0.0.1`, so that port 3000 stays reachable only from this host. A macvlan network works too, with an address of its own in the home network.

What the page **Found** suggests, your assistant reads too, with the tool `custoshome_gateway_suggestions`: which packages fit the systems found, at which address, and which findings no package knows yet. Together with the device lists of the router (FRITZ!Box, Omada) and `network_discovery_mdns_list` it can tell you what hides behind an address. It only reads; installing stays with you in the Workbench.

## What the compose file does

| Setting                                           | Why                                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------------------ |
| socket mounted                                    | Docker for the docker package, through CustosHome's reading list                     |
| `cap_add: [SETUID, SETGID, CHOWN]`                | the start finds the user for the data folder and the socket's group, then drops root |
| port `127.0.0.1:3000`                             | only the reverse proxy on this server reaches CustosHome                             |
| `read_only`, `cap_drop: [ALL]`, no new privileges | the container cannot change itself; data lives only in the volume                    |
| volume `custoshome-data`                          | database, packages and server key; see [Backup](#backup)                             |

## Data folder

Instead of the named volume you may mount a folder of the host, for example on a UGREEN NAS (UGOS) `/volume1/docker/custoshome:/data`. Nothing needs to be set: the start looks at the folder.

- It belongs to a normal user (your UGOS user, for example): CustosHome runs as exactly that user and changes no rights.
- It belongs to root, or is missing: the start creates it and hands what belongs to root to the image's user `node` (1000:1000).
- Then it writes a test file. If that fails, the page at the address of CustosHome and the log name the folder, both ids and the fix, such as `sudo chown -R 1000:1000 /volume1/docker/custoshome`. No `chmod 777` is needed. CustosHome looks again every few seconds and goes on by itself.

## Backup

The Workbench backs up CustosHome under **Backup**. A backup holds the database (accounts, connections with their sign-in data, rights, settings, log) and the installed packages, encrypted.

1. Open **Encryption** and download the **emergency sheet**. It holds the key; without it nobody can open a backup. Keep it away from the backups.
2. That is all: from now on CustosHome backs up every night at 02:00 and keeps the newest 7 daily, 4 weekly and 3 monthly backups. The first one is made at once. Every Sunday it restores the newest one on trial, without touching your data.

**Where the backups lie.** By default in `backups` in the data folder, on the same disk as the data. Better mount another disk or a folder of your NAS at `/backups`; CustosHome uses it by itself:

```yaml
volumes:
  - custoshome-data:/data
  - /volume2/backups/custoshome:/backups
```

If that folder belongs to root, the start hands the folder itself to CustosHome's user. If it belongs to somebody else, the log names the command that fixes it. For a copy off site, enter a WebDAV folder (Nextcloud, many NAS) at the bottom of **Backup**.

**Time.** 02:00 is the time of the time zone under **Workbench → Region** (at first Europe/Berlin). The area is hidden at first: the search finds it. A `TZ` of the container wins.

**Restore.** Choose the backup under **Backup → Restore** and confirm. CustosHome backs up the current state first, puts the backup in place, ends and is started again by Docker (`restart: unless-stopped`). Meanwhile AI assistants get "try again in a moment". What was changed after the backup is gone: a password changed since is the old one again, and an AI assistant connected or renewed since may have to be connected again. A device signed out since then may be signed in again, so end what must not be there under **Users** and **AI assistants**.

**On a new machine.** Set CustosHome up as on the first start, upload the `.backup` file under **Backup** and restore it with the key from the emergency sheet. The public address comes from the backup too; if it has changed, set `CUSTOSHOME_PUBLIC_URL`.

## Log

CustosHome writes down what it does: start and stop, sign-ins, changes, tool calls and troubles. Each line goes to the output of the container (`docker compose logs custoshome`) and into the Workbench under **Log**, where you filter and search it, and switch on the debug mode for 24 hours while you look for an error. Under **Logging** you choose how much is written, whether it lies in memory (as it is at first) or on the disk in the data folder, for how long, and whether it also goes to a log server. It names who did what and how it ended, never a password, a key or what a system answered. What exactly an AI assistant called stands under **Calls**.

**Reported errors.** Everyone can send **Report an error** from the menu under their name; they see beforehand what goes along. It arrives in the Workbench under **Reported errors**, next to errors that the page and the server noticed themselves. Nothing of it leaves CustosHome. It lies in `errors.db` in the data folder; a backup leaves it out.

**System health** shows the load of the container, its processes, and how full the data and backup folders are.

**The search** in the app bar of the Workbench finds areas, settings, people and pages of the manual. For the manual CustosHome fetches the search index of its website when somebody searches, at most once a day; what you search for stays with you.

## Settings

None is required. Each one only overrides; all start with `CUSTOSHOME_`. The old names without prefix still work for a while, with a warning in the log.

| Variable                        | Default                                                          | What                                                                                                    |
| ------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `CUSTOSHOME_PUBLIC_URL`         | the address from the setup assistant                             | the https address claude.ai reaches CustosHome at                                                       |
| `CUSTOSHOME_DOCKER_SOCKET`      | `/var/run/docker.sock` when it is mounted                        | another path, or `off` for no Docker                                                                    |
| `CUSTOSHOME_DOCKER_BRIDGE_PORT` | `2375`                                                           | port of the reading list inside the container                                                           |
| `CUSTOSHOME_TRUST_PROXY`        | `auto`                                                           | which proxies may set the client address (see basis-app)                                                |
| `CUSTOSHOME_PORT`               | `3000`                                                           | port inside the container                                                                               |
| `CUSTOSHOME_HOST`               | all addresses                                                    | address to listen on; `127.0.0.1` with `network_mode: host`                                             |
| `CUSTOSHOME_DATA_DIR`           | `/data`                                                          | database, server key, `RESCUE` file                                                                     |
| `CUSTOSHOME_BACKUP_DIR`         | `/backups` when it is mounted, else `backups` in the data folder | another folder for the backups                                                                          |
| `CUSTOSHOME_LOG_LEVEL`          | `info`                                                           | how much the log tells until you choose it under **Logging**: `error`, `warn`, `info`, `debug`, `trace` |

The public address is not read from each request's Host header: it goes into the sign-in answers for claude.ai (OAuth), and a forged header must not change it. It is confirmed once in the setup assistant and kept.

For working on CustosHome, [`compose.dev.yml`](../compose.dev.yml) builds the image from the source instead of pulling it: `docker compose -f docker-compose.yml -f compose.dev.yml up -d --build`.

## Emergency access

If nobody can sign in any more, open `/emergency` at the address of CustosHome from the home network, enter the emergency code of the emergency sheet and set a new password. Without a sheet, write `EMERGENCY_ACCESS` into the file `RESCUE` in the data volume; a one-time link then appears in that file.

```sh
docker compose exec custoshome sh -c 'echo EMERGENCY_ACCESS > /data/RESCUE'
```
