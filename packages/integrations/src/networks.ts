import ipaddr from 'ipaddr.js';

/** Only ordinary internet addresses. Private, loopback, link-local, metadata and tunnels are not. */
export function isPublicAddress(address: string): boolean {
  return ipaddr.isValid(address) && ipaddr.process(address).range() === 'unicast';
}

/**
 * Reads the operator's list of internal networks, such as `10.0.0.0/8,fd00::/8`, and returns a test
 * for them. Link-local addresses never match: cloud providers hand out credentials there.
 */
export function parseNetworks(list: string): (address: string) => boolean {
  const networks = list
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => ipaddr.parseCIDR(entry));
  return (address) => {
    if (!ipaddr.isValid(address)) return false;
    const ip = ipaddr.process(address);
    if (ip.range() === 'linkLocal') return false;
    return networks.some(
      ([network, bits]) => ip.kind() === network.kind() && ip.match(network, bits),
    );
  };
}
