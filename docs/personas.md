# Personas

**English** · [Deutsch](personas.de.md)

Every issue of CustosHome starts from one of these people: who needs it, in which situation. All of them are made up.

## Usual use

How much CustosHome holds and who uses it, so that everybody builds and checks for the same size. With the large case its lists open and its search answers within about a second on an ordinary home server.

|                                       | Ordinary | Large     |
| ------------------------------------- | -------- | --------- |
| Installed packages                    | 6        | 30        |
| Connections to systems                | 8        | 40        |
| Calls of tools in the log             | 50,000   | 1,000,000 |
| People with an account                | 3        | 10        |
| AI assistants and programs with a key | 3        | 15        |
| Requests that wait for a yes          | 1        | 50        |
| Open at the same time                 | 1        | 5         |

## Sam, who runs the home · `persona:sam`

Sam has a small server at home with containers, a reverse proxy, the network controller, a NAS, Home Assistant and Homey. Sam is the admin of CustosHome: installs it with Docker, connects each system once, and decides in the table of rights which assistant may do what. Sam wants to ask Claude "why is the NAS slow?" from the phone without opening a port for every system, and wants nothing to change without a yes.

**Matters to Sam:** one door instead of many, secrets that never reach the assistant, read-only to start, a log that shows what happened.

## Lea, who lives there too · `persona:lea`

Lea has her own account and connects her own assistant. She may turn on lights and see whether the internet is down, but not restart containers. She signs in with a second factor on her phone.

**Matters to Lea:** it just works, it never asks her for technical details, and she sees and ends her connections herself.

## The AI assistant · `persona:assistant`

Claude on claude.ai or in the apps, or another MCP client. It connects once by the address, signs in through OAuth for one person, and sees only the tools that this person and this connection may use. A tool that changes something first answers with a preview; the assistant asks the person and calls again with the confirmation.

**Matters to the assistant:** clear tool names and descriptions, answers in plain text with data where it helps, errors it can explain.

## Dana, who writes a package · `persona:dana`

Dana wants CustosHome to reach one more system, say a printer or a solar inverter. She writes a package: a manifest with its settings and tools, and code that runs in the sandbox, or a pass-through of an existing MCP server. She tests it with made-up data and publishes it through the registry.

**Matters to Dana:** a short guide, a template, checks that tell her what is wrong before the review.

## Mo, the maintainer · `persona:mo`

Mo keeps the image small and the CI lean, follows the releases of basis-app and ships CustosHome in the channels `next`, `beta` and `latest`.

**Matters to Mo:** shared workflows instead of copies, free CI minutes, no surprise in an update.
