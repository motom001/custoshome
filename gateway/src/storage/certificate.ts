import { type ConnectionOptions, type PeerCertificate, type TLSSocket, connect } from "node:tls";
import { isIP } from "node:net";
import { CONNECT_MS, StorageError, type Target } from "./types.ts";

/**
 * TLS for FTPS and WebDAV. Without a fingerprint in the settings only a certificate of a public authority for this host
 * counts. A device at home often signs its own: then the admin compares the fingerprint and enters it, and from there on
 * exactly this certificate is taken.
 */

const plain = (fingerprint: string) =>
  fingerprint
    .replace(/^sha-?256\s*[:=]?\s*/iu, "")
    .replace(/[^0-9a-f]/giu, "")
    .toUpperCase();

/** A fingerprint for people: in groups, so that it wraps on a narrow page. Pasted back, the spaces do not count. */
export const readable = (fingerprint: string) =>
  plain(fingerprint)
    .replace(/(..)(?=.)/gu, "$1:")
    .replace(/((?:..:){7}..):/gu, "$1 ");

const servername = (host: string) => (isIP(host) ? {} : { servername: host });

/** The options that take only the certificate `cert`, whose fingerprint the admin named. */
export function pinnedTo(cert: PeerCertificate, target: Target): ConnectionOptions {
  if (plain(cert.fingerprint256) !== plain(target.fingerprint))
    throw new StorageError(
      `The server shows another certificate than the one in the settings. It shows ${readable(cert.fingerprint256)}. ` +
        "Only an admin should enter it, after comparing it with the server.",
    );
  const base64 = cert.raw.toString("base64").replace(/.{1,64}/gu, "$&\n");
  return {
    ...servername(target.host),
    ca: [`-----BEGIN CERTIFICATE-----\n${base64}-----END CERTIFICATE-----\n`],
    // The certificate itself is the anchor, whoever signed it and whatever names stand in it.
    allowPartialTrustChain: true,
    checkServerIdentity: () => undefined,
  };
}

export const publicOnly = (target: Target): ConnectionOptions => servername(target.host);

/** Looks at the certificate of a TLS port; nothing is sent there. */
export function lookAt(target: Target): Promise<PeerCertificate> {
  return new Promise((done, failed) => {
    const socket: TLSSocket = connect(
      {
        host: target.host,
        port: target.port,
        rejectUnauthorized: false,
        ...servername(target.host),
      },
      () => {
        const cert = socket.getPeerCertificate();
        socket.destroy();
        done(cert);
      },
    );
    socket.setTimeout(CONNECT_MS, () =>
      socket.destroy(new StorageError("The server did not answer in time.")),
    );
    socket.on("error", failed);
  });
}

/** Is this a certificate Node did not trust? */
export const isUntrusted = (error: unknown) =>
  /CERT|SELF_SIGNED|ALTNAME|UNABLE_TO/u.test(
    String((error as { code?: unknown } | null)?.code ?? ""),
  );

/** Names the certificate, so that the admin can compare it and enter it. */
export const untrusted = (cert: PeerCertificate) =>
  new StorageError(
    "No public authority vouches for the certificate of the server, or it is for another name. If it is yours, " +
      `compare its fingerprint and enter it in the settings (admin): ${readable(cert.fingerprint256)}`,
  );
