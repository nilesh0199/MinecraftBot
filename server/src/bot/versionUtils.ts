import mineflayer from 'mineflayer';
import mc from 'minecraft-protocol';
import minecraftData from 'minecraft-data';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const mineflayerPkg = require('mineflayer/package.json');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const minecraftDataPkg = require('minecraft-data/package.json');

export interface SupportedVersionEntry {
  id: string;
  protocol: number | null;
  isLatest: boolean;
}

export interface SupportedVersionsInfo {
  mineflayerVersion: string;
  minecraftDataVersion: string;
  latestSupportedVersion: string;
  oldestSupportedVersion: string;
  versions: SupportedVersionEntry[];
}

export interface VersionCheckResult {
  supported: boolean;
  resolvedVersion?: string;
  protocol?: number;
  reason?: string;
}

export interface ServerProbeResult {
  ok: boolean;
  protocol?: number;
  versionName?: string;
  matchedVersion?: string;
  supported?: boolean;
  reason?: string;
}

const getTestedVersions = (): string[] => {
  const list = (mineflayer as any).testedVersions;
  return Array.isArray(list) ? list : ['1.21.11', '26.1'];
};

export function getLatestSupportedVersion(): string {
  return (mineflayer as any).latestSupportedVersion || getTestedVersions()[getTestedVersions().length - 1] || '26.1';
}

export function getOldestSupportedVersion(): string {
  return (mineflayer as any).oldestSupportedVersion || getTestedVersions()[0] || '1.8.8';
}

export function getMineflayerVersion(): string {
  return mineflayerPkg?.version || 'unknown';
}

export function getMinecraftDataVersion(): string {
  return minecraftDataPkg?.version || 'unknown';
}

export function getSupportedVersionsInfo(): SupportedVersionsInfo {
  const tested = getTestedVersions();
  const latest = getLatestSupportedVersion();
  const oldest = getOldestSupportedVersion();
  const pcByName = (minecraftData as any).versionsByMinecraftVersion?.pc || {};

  const versions: SupportedVersionEntry[] = [...tested].reverse().map((id) => ({
    id,
    protocol: typeof pcByName[id]?.version === 'number' ? pcByName[id].version : null,
    isLatest: id === latest,
  }));

  return {
    mineflayerVersion: getMineflayerVersion(),
    minecraftDataVersion: getMinecraftDataVersion(),
    latestSupportedVersion: latest,
    oldestSupportedVersion: oldest,
    versions,
  };
}

export function checkVersionSupport(rawVersion: string): VersionCheckResult {
  const version = (rawVersion || '').trim();
  const latest = getLatestSupportedVersion();
  const oldest = getOldestSupportedVersion();
  const mfVer = getMineflayerVersion();

  if (!version) {
    return { supported: false, reason: 'Minecraft version cannot be empty.' };
  }

  try {
    const data = minecraftData(version);
    if (data && data.protocol && data.version) {
      return {
        supported: true,
        resolvedVersion: data.version.minecraftVersion || version,
        protocol: data.version.version,
      };
    }
  } catch {
    // Fall through to unsupported result
  }

  return {
    supported: false,
    reason: `Minecraft ${version} is not supported by installed mineflayer v${mfVer} (supported: ${oldest} – ${latest}). Update mineflayer/minecraft-data or use Auto-Detect / ViaVersion on the server.`,
  };
}

/**
 * Matches Minecraft 1.21+ and year-based releases (26.1, 26.2, ...).
 */
export function isModernVersion(version: string | undefined): boolean {
  if (!version) return false;
  const match = version.match(/^(\d+)\.(\d+)/);
  if (!match) return false;
  const major = parseInt(match[1], 10);
  const minor = parseInt(match[2], 10);
  if (major >= 26) return true;
  if (major === 1 && minor >= 21) return true;
  return false;
}

/**
 * Extracts Minecraft release version strings (both 1.x(.y) and 26.x(.y)+) from kick/error text.
 */
export function extractVersionFromMessage(message: string): string | null {
  if (!message) return null;
  const match = message.match(/(?:use|on|version|client|server)\s*:?\s*((?:1\.\d+|[2-9]\d\.\d+)(?:\.\d+)?)/i);
  if (match && match[1]) return match[1];
  return null;
}

function findSupportedVersionByProtocol(protocol: number): string | null {
  const tested = getTestedVersions();
  const pcByName = (minecraftData as any).versionsByMinecraftVersion?.pc || {};

  // Prefer mineflayer's testedVersions (newest first) for maximum compatibility
  for (let i = tested.length - 1; i >= 0; i--) {
    const id = tested[i];
    if (pcByName[id]?.version === protocol) {
      const check = checkVersionSupport(id);
      if (check.supported) return id;
    }
  }

  // Fallback to any non-snapshot PC release in minecraft-data with protocol definitions
  const pcVersions: any[] = (minecraftData as any).versions?.pc || [];
  for (const entry of pcVersions) {
    if (entry?.version !== protocol) continue;
    const name = String(entry.minecraftVersion || '');
    if (!name || /snapshot|pre|rc|\dw\d/i.test(name)) continue;
    const check = checkVersionSupport(name);
    if (check.supported) return name;
  }

  return null;
}

/**
 * Non-fatal status ping used in Auto-Detect mode to catch unsupported future MC versions
 * before mineflayer throws inside its async connect_allowed callback.
 */
export function probeServerVersion(
  host: string,
  port: number,
  timeoutMs: number = 5000
): Promise<ServerProbeResult> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (result: ServerProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      done({ ok: false, reason: 'Status ping timed out' });
    }, timeoutMs);

    try {
      mc.ping({ host, port, closeTimeout: timeoutMs }, (err: any, response: any) => {
        if (err || !response || typeof response === 'string') {
          done({ ok: false, reason: err?.message || 'Status ping failed' });
          return;
        }

        const protocol = response?.version?.protocol;
        const versionName = String(response?.version?.name || 'unknown');

        if (typeof protocol !== 'number') {
          done({ ok: false, versionName, reason: 'Server did not advertise protocol version' });
          return;
        }

        const matchedVersion = findSupportedVersionByProtocol(protocol);
        if (matchedVersion) {
          done({
            ok: true,
            protocol,
            versionName,
            matchedVersion,
            supported: true,
          });
          return;
        }

        const latest = getLatestSupportedVersion();
        const oldest = getOldestSupportedVersion();
        const mfVer = getMineflayerVersion();
        done({
          ok: true,
          protocol,
          versionName,
          supported: false,
          reason: `Server reports "${versionName}" (protocol ${protocol}), which is not yet supported by installed mineflayer v${mfVer} (supported: ${oldest} – ${latest}). Update mineflayer/minecraft-data or use ViaVersion on the server.`,
        });
      });
    } catch (err: any) {
      done({ ok: false, reason: err?.message || 'Status ping error' });
    }
  });
}

export function classifyConnectionError(
  err: any,
  requestedVersion?: string
): { message: string; fatal: boolean } {
  const code = String(err?.code || '');
  const rawMsg = String(err?.message || err || 'Connection error');
  const lower = rawMsg.toLowerCase();
  const latest = getLatestSupportedVersion();
  const oldest = getOldestSupportedVersion();
  const mfVer = getMineflayerVersion();

  if (
    lower.includes('is not supported') ||
    lower.includes('no data for version') ||
    lower.includes('unsupported protocol') ||
    lower.includes('unsupported version') ||
    lower.includes('unknown version') ||
    lower.includes('invalid version') ||
    lower.includes('invalid protocol')
  ) {
    const versionNote = requestedVersion && requestedVersion !== 'auto'
      ? ` (requested: ${requestedVersion})`
      : '';
    return {
      fatal: true,
      message: `Unsupported Minecraft version${versionNote}. Installed mineflayer v${mfVer} supports ${oldest} – ${latest}. Update dependencies or install ViaVersion on the server. (${rawMsg})`,
    };
  }

  if (
    lower.includes('failed to verify username') ||
    lower.includes('invalid session') ||
    lower.includes('unverified username') ||
    lower.includes('online-mode')
  ) {
    return {
      fatal: true,
      message: 'Server rejected offline login (online-mode=true or invalid session). CraftBot requires cracked/offline-mode access.',
    };
  }

  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || lower.includes('getaddrinfo')) {
    return {
      fatal: false,
      message: 'Could not resolve server hostname (DNS lookup failed). Check the server address for typos.',
    };
  }

  if (code === 'ECONNREFUSED' || lower.includes('econnrefused')) {
    return {
      fatal: false,
      message: 'Connection refused — the Minecraft server is offline or the port is closed.',
    };
  }

  if (code === 'ETIMEDOUT' || lower.includes('etimedout')) {
    return {
      fatal: false,
      message: 'Minecraft server is offline or unreachable (Connection timed out).',
    };
  }

  if (code === 'ECONNRESET' || lower.includes('econnreset')) {
    return {
      fatal: false,
      message: 'Minecraft server connection was reset (Server offline or restarting).',
    };
  }

  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
    return {
      fatal: false,
      message: 'Server network is unreachable. Check your internet connection and server address.',
    };
  }

  return { fatal: false, message: rawMsg };
}
