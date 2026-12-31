import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import ssh2 from "ssh2";
import { afterEach, describe, expect, it } from "vitest";
import { FileStorages, checkFileStorage } from "../file-storage.ts";
import { type Fake, fakeFtp, fakeSftp, fakeWebdav } from "./fake-servers.test-support.ts";
import { fakeNfs, fakeSmb } from "./fake-shares.test-support.ts";
import { cmac, md4, ntowf, rc4 } from "./ntlm.ts";
import { openDrive } from "./open.ts";
import { partsOf, plainKey, targetOf } from "./target.ts";
import { type Drive, reasonOf } from "./types.ts";
import { readMultistatus } from "./webdav.ts";

/** One key in about 200 that ssh2 makes cannot be read by itself again. */
const hostKey = (): string => {
  const key = ssh2.utils.generateKeyPairSync("ed25519").private;
  return ssh2.utils.parseKey(key) instanceof Error ? hostKey() : key;
};
const bytesOf = async (stream: Readable) => {
  const parts: Buffer[] = [];
  for await (const p of stream) parts.push(p as Buffer);
  return Buffer.concat(parts);
};
const why = (work: Promise<unknown>) => work.then(() => "it worked", reasonOf);

describe("settings of a file storage", () => {
  it("reads servers with and without port, for every protocol", () => {
    const read = (protocol: string, server: string) => {
      const t = targetOf({ protocol, server })!;
      return [t.scheme, t.host, t.port, t.basePath];
    };
    expect(read("sftp", "192.0.2.10")).toEqual(["https", "192.0.2.10", 22, ""]);
    expect(read("sftp", "sftp://nas.home.example:2222")[2]).toBe(2222);
    // The usual port of http is no exception.
    expect(read("sftp", "nas.home.example:80")[2]).toBe(80);
    expect(read("ftps", "[2001:db8::1]:2121")).toEqual(["https", "2001:db8::1", 2121, ""]);
    expect(read("ftps_implicit", "nas")[2]).toBe(990);
    expect(read("webdav", "nas.home.example/dav/")).toEqual([
      "https",
      "nas.home.example",
      443,
      "/dav",
    ]);
    expect(read("webdav", "http://nas:5005/my%20files")).toEqual([
      "http",
      "nas",
      5005,
      "/my files",
    ]);
    expect(read("webdav", "http://nas/dav")[2]).toBe(80);
    expect(targetOf({ protocol: "sftp", server: " " })).toBeNull();
    expect(targetOf({ server: "nas", folder: "files//in/" })).toMatchObject({
      protocol: "sftp",
      root: "/files/in",
    });
  });

  it("refuses what is no server, and a folder that leads out", () => {
    for (const values of [
      { protocol: "sftp", server: "https://nas" },
      { protocol: "sftp", server: "nas/files" },
      { protocol: "webdav", server: "ftp://nas" },
      { protocol: "webdav", server: "https://sam:secret@nas/dav" },
      { protocol: "sftp", server: "nas", folder: "../etc" },
      { protocol: "ftp", server: "nas", user: "sam\r\nDELE x" },
      { protocol: "ftp", server: "nas", fingerprint: "AA:BB" },
      { protocol: "gopher", server: "nas" },
      { protocol: "smb", server: "nas" },
      { protocol: "smb", server: "nas", share: "files/in" },
      { protocol: "nfs", server: "nas", share: "/volume1/../etc" },
      { protocol: "nfs", server: "nas", share: "/volume1", uid: "sam" },
    ])
      expect(() => targetOf(values), JSON.stringify(values)).toThrow();
  });

  it("reads shares, and keeps to the protocols of the package", () => {
    expect(targetOf({ server: "nas", share: "\\\\nas\\Documents" }, ["smb"])).toMatchObject({
      protocol: "smb",
      port: 445,
      share: "Documents",
    });
    expect(targetOf({ server: "nas", share: "/volume1/docs/", gid: 100 }, ["nfs"])).toMatchObject({
      protocol: "nfs",
      share: "/volume1/docs",
      uid: 1000,
      gid: 100,
    });
    expect(() => targetOf({ server: "nas", protocol: "sftp" }, ["ftps", "ftp"])).toThrow();
  });

  it("knows what a package may say", () => {
    for (const good of [{}, { maxMB: 200 }, { protocols: ["ftps", "ftp"] }])
      expect(checkFileStorage(good)).toEqual([]);
    for (const bad of [null, { maxMB: 0 }, { protocols: [] }, { protocols: ["gopher"] }])
      expect(checkFileStorage(bad)).toHaveLength(1);
  });

  it("keeps every path below the start folder", () => {
    expect(partsOf("/Invoices//2026/./a b.pdf")).toEqual(["Invoices", "2026", "a b.pdf"]);
    expect(partsOf("..a/b..")).toEqual(["..a", "b.."]);
    for (const path of [
      "..",
      "a/../../b",
      "a\\..\\b",
      "a\r\nDELE b",
      "a\0",
      undefined,
      "x".repeat(1001),
    ])
      expect(() => partsOf(path), String(path)).toThrow();
  });

  it("puts the line breaks back into a pasted key", () => {
    const key = hostKey();
    expect(ssh2.utils.parseKey(plainKey(key.replace(/\n/gu, " ")))).not.toBeInstanceOf(Error);
  });
});

it("reads lists of a WebDAV server whatever its prefixes are", () => {
  const xml = (p: string, ns: string) =>
    `<?xml version="1.0"?><${p}multistatus ${ns}="DAV:"><${p}response><${p}href>https://nas/dav/a%20%26%20b/</${p}href>` +
    `<${p}propstat><${p}prop><${p}getcontentlength/></${p}prop><${p}status>HTTP/1.1 404 Not Found</${p}status></${p}propstat>` +
    `<${p}propstat><${p}prop><${p}resourcetype><${p}collection/></${p}resourcetype></${p}prop><${p}status>HTTP/1.1 200 OK</${p}status></${p}propstat>` +
    `</${p}response></${p}multistatus>`;
  for (const answer of [xml("", "xmlns"), xml("d:", "xmlns:d")])
    expect(readMultistatus(answer)).toEqual([
      { path: "/dav/a & b", name: "a & b", folder: true, bytes: null, modified: null },
    ]);
  expect(() => readMultistatus("<html><p>Hello</html>")).toThrow("no WebDAV address");
});

describe.each(["sftp", "ftp", "webdav", "smb", "nfs"])("files over %s", (protocol) => {
  let fake: Fake | undefined;
  let drive: Drive | undefined;
  afterEach(async () => {
    drive?.close();
    await fake?.stop();
  });
  const sign = (values: Record<string, unknown> = {}) => {
    const target = targetOf({
      protocol,
      server: protocol === "webdav" ? `http://${fake!.at}/dav` : fake!.at,
      ...(protocol === "smb" || protocol === "nfs" ? { share: "files" } : {}),
      folder: "home",
      user: "sam",
      password: "demo-pass",
      ...values,
    })!;
    target.portmap = target.port;
    return openDrive(target, { key: null, saw: async () => {} });
  };
  const begin = async () => {
    fake = await {
      sftp: () => fakeSftp(hostKey()),
      ftp: fakeFtp,
      webdav: fakeWebdav,
      smb: () => fakeSmb(),
      nfs: fakeNfs,
    }[protocol]!();
    mkdirSync(join(fake.dir, "home"));
    drive = await sign();
    return { drive, home: join(fake.dir, "home") };
  };

  it("stores, lists, reads, replaces, moves and deletes", async () => {
    const { drive, home } = await begin();
    const big = randomBytes(300_000);
    await drive.makeFolder("/home/Rech nungen");
    const path = "/home/Rech nungen/Größe #1 100%.pdf";
    await drive.write(path, Readable.from([big]), big.length, false);
    expect(readFileSync(join(home, "Rech nungen/Größe #1 100%.pdf")).equals(big)).toBe(true);
    expect(await drive.stat(path)).toMatchObject({ folder: false, bytes: big.length });
    expect(await drive.stat("/home/Rech nungen")).toMatchObject({ folder: true, bytes: null });
    expect(await drive.stat("/home/nothing")).toBeNull();
    expect((await drive.list("/home")).map((e) => [e.name, e.folder])).toEqual([
      ["Rech nungen", true],
    ]);
    expect((await bytesOf(await drive.read(path))).equals(big)).toBe(true);

    expect(await why(drive.write(path, Readable.from(["x"]), 1, false))).toMatch(/already/u);
    expect(readFileSync(join(fake!.dir, path)).length).toBe(big.length);
    await drive.write(path, Readable.from([Buffer.from("new")]), 3, true);
    expect(String(await bytesOf(await drive.read(path)))).toBe("new");
    // Nothing half stays behind.
    expect(readdirSync(join(home, "Rech nungen"))).toEqual(["Größe #1 100%.pdf"]);

    expect(await why(drive.remove("/home/Rech nungen", true))).toMatch(/not empty/u);
    await drive.move(path, "/home/moved.pdf");
    expect(existsSync(join(home, "moved.pdf"))).toBe(true);
    await drive.remove("/home/moved.pdf", false);
    await drive.remove("/home/Rech nungen", true);
    expect(readdirSync(home)).toEqual([]);
  });

  it("says why it does not work", async () => {
    const { drive } = await begin();
    // WebDAV signs in with every request, so only the first one notices.
    const first = async (values: Record<string, unknown>) => {
      const other = await sign(values);
      await other.list("/home").finally(() => other.close());
    };
    if (protocol === "nfs")
      expect(await why(first({ share: "/other" }))).toMatch(/does not share this folder/u);
    else expect(await why(first({ password: "wrong" }))).toMatch(/did not accept the user/u);
    expect(
      await why(first({ server: `${protocol === "webdav" ? "http://" : ""}127.0.0.1:1` })),
    ).toMatch(/Nobody answers/u);
    expect(await why(drive.list("/home/nothing"))).toMatch(/no such/u);
    expect(await why(drive.read("/home/nothing").then(bytesOf))).toMatch(/no such/u);
  });
});

describe("an SFTP server", () => {
  let fake: Fake;
  afterEach(() => fake.stop());
  const target = (fingerprint = "") =>
    targetOf({ server: fake.at, folder: "home", user: "sam", password: "demo-pass", fingerprint })!;

  it("gets no password when it shows another key than before", async () => {
    fake = await fakeSftp(hostKey());
    mkdirSync(join(fake.dir, "home"));
    let saw = "";
    (await openDrive(target(), { key: null, saw: async (k) => void (saw = k) })).close();
    expect(saw).toMatch(/^SHA256:[\w+/]{43}$/u);
    // Known, or named in the settings: nothing new to remember.
    const never = async () => {
      throw new Error("remembered again");
    };
    (await openDrive(target(), { key: saw, saw: never })).close();
    (await openDrive(target(saw), { key: saw, saw: never })).close();
    fake.seen.length = 0;
    const other = `SHA256:${"x".repeat(43)}`;
    expect(await why(openDrive(target(), { key: other, saw: never }))).toContain(
      `than before: ${saw}`,
    );
    expect(await why(openDrive(target(other), { key: saw, saw: never }))).toContain(
      "in the settings",
    );
    expect(fake.seen).toEqual([]);
  });

  it("follows links only within the start folder", async () => {
    fake = await fakeSftp(hostKey());
    mkdirSync(join(fake.dir, "home/in"), { recursive: true });
    mkdirSync(join(fake.dir, "secret"));
    writeFileSync(join(fake.dir, "secret/a.txt"), "no");
    symlinkSync(join(fake.dir, "secret"), join(fake.dir, "home/out"));
    symlinkSync(join(fake.dir, "home/in"), join(fake.dir, "home/link"));
    const drive = await openDrive(target(), { key: null, saw: async () => {} });
    const seen = Object.fromEntries((await drive.list("/home")).map((e) => [e.name, e.folder]));
    expect(seen).toEqual({ in: true, link: true, out: false });
    for (const work of [
      () => drive.list("/home/out"),
      () => drive.read("/home/out/a.txt"),
      () => drive.stat("/home/out/a.txt"),
      () => drive.write("/home/out/b.txt", Readable.from(["x"]), 1, false),
      () => drive.remove("/home/out/a.txt", false),
      () => drive.move("/home/out/a.txt", "/home/a.txt"),
      () => drive.makeFolder("/home/out/new"),
    ])
      expect(await why(work())).toContain("leads out of the start folder");
    expect(readdirSync(join(fake.dir, "secret"))).toEqual(["a.txt"]);
    drive.close();
  });
});

it("has the old cryptography of Windows right", () => {
  const hex = (b: Buffer) => b.toString("hex");
  // RFC 1320, MS-NLMP 4.2.4.1.1, RFC 4493.
  expect(hex(md4(Buffer.from("abc")))).toBe("a448017aaf21d8525fc10ae87aa6729d");
  expect(hex(md4(Buffer.alloc(80, "1234567890")))).toBe("e33b4ddc9c38f2199c3e7b164fcc0536");
  expect(hex(ntowf("Domain\\User", "Password"))).toBe("0c868a403bfd7a93a3001ef22ef02e3f");
  expect(hex(rc4(Buffer.from("Key"), Buffer.from("Plaintext")))).toBe("bbf316e8d940af0ad3");
  const key = Buffer.from("2b7e151628aed2a6abf7158809cf4f3c", "hex");
  const text = Buffer.from(
    "6bc1bee22e409f96e93d7e117393172aae2d8a571e03ac9c9eb76fac45af8e5130c81c46a35ce411",
    "hex",
  );
  expect(hex(cmac(key, text.subarray(0, 0)))).toBe("bb1d6929e95937287fa37d129b756746");
  expect(hex(cmac(key, text.subarray(0, 16)))).toBe("070a16b46b4d4144f79bdd9dd04a287c");
  expect(hex(cmac(key, text))).toBe("dfa66747de9ae63030ca32611497c827");
});

describe("a Windows share", () => {
  let fake: Fake;
  afterEach(() => fake.stop());
  const sign = (values: Record<string, unknown> = {}) =>
    openDrive(
      targetOf({
        protocol: "smb",
        server: fake.at,
        share: "files",
        user: "sam",
        password: "demo-pass",
        ...values,
      })!,
      { key: null, saw: async () => {} },
    );

  it("lets nobody in as a guest and takes no answer that was changed", async () => {
    fake = await fakeSmb({ guest: true });
    expect(await why(sign({ user: "nobody" }))).toContain("only as a guest");
    await fake.stop();
    fake = await fakeSmb({ tampers: true });
    expect(await why(sign())).toContain("is not signed");
  });

  it("is what a package for SMB alone reaches, and the test says what is not encrypted", async () => {
    fake = await fakeSmb();
    const storages = new FileStorages({
      manager: {
        contents: async () => ({ fileStorage: { protocols: ["smb"] } }),
        settingValues: async () => ({
          server: fake.at,
          share: "files",
          folder: "/",
          user: "sam",
          password: "demo-pass",
        }),
      },
      settings: { get: async () => null, set: async () => {} },
    } as unknown as ConstructorParameters<typeof FileStorages>[0]);
    expect(await storages.check("smb")).toMatchObject({
      ok: true,
      answer: expect.stringMatching(/^0 entries.*Signed but not encrypted/u),
    });
  });

  it("refuses names that mean something else to Windows", async () => {
    fake = await fakeSmb();
    expect(await why(sign({ share: "nope" }))).toContain("no share of this name");
    const drive = await sign();
    writeFileSync(join(fake.dir, "a.txt"), "x");
    for (const path of ["/a.txt:hidden", "/*", "/a?"])
      expect(await why(drive.stat(path))).toContain("must not have");
    drive.close();
  });
});

it("follows no link over NFS", async () => {
  const fake = await fakeNfs();
  mkdirSync(join(fake.dir, "secret"));
  writeFileSync(join(fake.dir, "secret/a.txt"), "no");
  symlinkSync(join(fake.dir, "secret"), join(fake.dir, "out"));
  const target = targetOf({ protocol: "nfs", server: fake.at, share: "/files", uid: 1026 })!;
  target.portmap = target.port;
  const drive = await openDrive(target, { key: null, saw: async () => {} });
  expect(fake.seen).toEqual(["mount /files as 1026"]);
  for (const work of [
    () => drive.list("/out"),
    () => drive.read("/out"),
    () => drive.stat("/out/a.txt"),
    () => drive.write("/out/b.txt", Readable.from(["x"]), 1, false),
    () => drive.move("/out/a.txt", "/a.txt"),
  ])
    expect(await why(work())).toContain("Links are not followed");
  expect(readdirSync(join(fake.dir, "secret"))).toEqual(["a.txt"]);
  drive.close();
  await fake.stop();
});
