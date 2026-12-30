const BLOCKED_METADATA_HOSTS = new Set([
  "169.254.169.254",
  "100.100.100.200",
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "metadata.azure.internal",
  "fd00:ec2::254",
]);

function normalizeHost(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
}

/**
 * Extract an IPv4 address from an IPv4-mapped IPv6 literal such as
 * `::ffff:169.254.169.254` or URL-normalized `::ffff:a9fe:a9fe`.
 */
export function extractMappedIpv4(rawHost: string): string | null {
  const host = normalizeHost(rawHost);
  const dotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(host);
  if (dotted?.[1]) return dotted[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (hex?.[1] && hex[2]) {
    const hi = Number.parseInt(hex[1], 16);
    const lo = Number.parseInt(hex[2], 16);
    return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
  }
  return null;
}

function parseIpv4Octets(
  ip: string,
): readonly [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    octets.push(n);
  }
  const [o0, o1, o2, o3] = octets;
  if (
    o0 === undefined ||
    o1 === undefined ||
    o2 === undefined ||
    o3 === undefined
  ) {
    return null;
  }
  return [o0, o1, o2, o3];
}

/**
 * Returns true if the hostname or IP refers to a cloud instance metadata
 * endpoint (AWS / GCP / Azure / Alibaba Cloud). Always blocked in all modes.
 */
export function isMetadataHostOrIp(rawHostOrIp: string): boolean {
  const host = normalizeHost(rawHostOrIp);
  if (!host) return false;
  if (BLOCKED_METADATA_HOSTS.has(host) || host.startsWith("169.254.")) {
    return true;
  }
  const mapped = extractMappedIpv4(host);
  if (
    mapped &&
    (BLOCKED_METADATA_HOSTS.has(mapped) || mapped.startsWith("169.254."))
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true if an IPv4 or IPv6 address is loopback, private (RFC1918 / ULA),
 * link-local, CGNAT (RFC6598), unspecified, or multicast.
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = normalizeHost(rawIp);
  if (!ip) return true;
  if (isMetadataHostOrIp(ip)) return true;

  const mapped = extractMappedIpv4(ip);
  const v4Candidate = mapped ?? ip;
  const octets = parseIpv4Octets(v4Candidate);
  if (octets) {
    const [a, b] = octets;
    if (a === 0) return true; // 0.0.0.0/8 unspecified
    if (a === 10) return true; // 10.0.0.0/8 RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  // IPv6 checks
  if (
    ip === "::" ||
    ip === "::1" ||
    ip === "0:0:0:0:0:0:0:0" ||
    ip === "0:0:0:0:0:0:0:1"
  ) {
    return true;
  }
  const firstGroup = ip.split(":")[0] ?? "";
  if (firstGroup) {
    const value = Number.parseInt(firstGroup, 16);
    if (!Number.isNaN(value)) {
      if ((value & 0xfe00) === 0xfc00) return true; // fc00::/7 Unique Local
      if ((value & 0xffc0) === 0xfe80) return true; // fe80::/10 Link-Local
      if ((value & 0xff00) === 0xff00) return true; // ff00::/8 Multicast
    }
  }
  return false;
}

export function isBlockedHostname(
  rawHostname: string,
  options: { readonly blockPrivate: boolean },
): boolean {
  const host = normalizeHost(rawHostname);
  if (!host) return true;
  if (isMetadataHostOrIp(host)) return true;
  if (!options.blockPrivate) return false;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  if (isPrivateOrReservedIp(host)) {
    return true;
  }
  return false;
}
