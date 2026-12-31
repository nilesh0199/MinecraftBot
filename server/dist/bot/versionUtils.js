"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getLatestSupportedVersion = getLatestSupportedVersion;
exports.getOldestSupportedVersion = getOldestSupportedVersion;
exports.getMineflayerVersion = getMineflayerVersion;
exports.getMinecraftDataVersion = getMinecraftDataVersion;
exports.getSupportedVersionsInfo = getSupportedVersionsInfo;
exports.checkVersionSupport = checkVersionSupport;
exports.isModernVersion = isModernVersion;
exports.extractVersionFromMessage = extractVersionFromMessage;
exports.probeServerVersion = probeServerVersion;
exports.classifyConnectionError = classifyConnectionError;
const mineflayer_1 = __importDefault(require("mineflayer"));
const minecraft_protocol_1 = __importDefault(require("minecraft-protocol"));
const minecraft_data_1 = __importDefault(require("minecraft-data"));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const mineflayerPkg = require('mineflayer/package.json');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const minecraftDataPkg = require('minecraft-data/package.json');
const getTestedVersions = () => {
    const list = mineflayer_1.default.testedVersions;
    return Array.isArray(list) ? list : ['1.21.11', '26.1'];
};
function getLatestSupportedVersion() {
    return mineflayer_1.default.latestSupportedVersion || getTestedVersions()[getTestedVersions().length - 1] || '26.1';
}
function getOldestSupportedVersion() {
    return mineflayer_1.default.oldestSupportedVersion || getTestedVersions()[0] || '1.8.8';
}
function getMineflayerVersion() {
    return mineflayerPkg?.version || 'unknown';
}
function getMinecraftDataVersion() {
    return minecraftDataPkg?.version || 'unknown';
}
function getSupportedVersionsInfo() {
    const tested = getTestedVersions();
    const latest = getLatestSupportedVersion();
    const oldest = getOldestSupportedVersion();
    const pcByName = minecraft_data_1.default.versionsByMinecraftVersion?.pc || {};
    const versions = [...tested].reverse().map((id) => ({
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
function checkVersionSupport(rawVersion) {
    const version = (rawVersion || '').trim();
    const latest = getLatestSupportedVersion();
    const oldest = getOldestSupportedVersion();
    const mfVer = getMineflayerVersion();
    if (!version) {
        return { supported: false, reason: 'Minecraft version cannot be empty.' };
    }
    try {
        const data = (0, minecraft_data_1.default)(version);
        if (data && data.protocol && data.version) {
            return {
                supported: true,
                resolvedVersion: data.version.minecraftVersion || version,
                protocol: data.version.version,
            };
        }
    }
    catch {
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
function isModernVersion(version) {
    if (!version)
        return false;
    const match = version.match(/^(\d+)\.(\d+)/);
    if (!match)
        return false;
    const major = parseInt(match[1], 10);
    const minor = parseInt(match[2], 10);
    if (major >= 26)
        return true;
    if (major === 1 && minor >= 21)
        return true;
    return false;
}
/**
 * Extracts Minecraft release version strings (both 1.x(.y) and 26.x(.y)+) from kick/error text.
 */
function extractVersionFromMessage(message) {
    if (!message)
        return null;
    const match = message.match(/(?:use|on|version|client|server)\s*:?\s*((?:1\.\d+|[2-9]\d\.\d+)(?:\.\d+)?)/i);
    if (match && match[1])
        return match[1];
    return null;
}
function findSupportedVersionByProtocol(protocol) {
    const tested = getTestedVersions();
    const pcByName = minecraft_data_1.default.versionsByMinecraftVersion?.pc || {};
    // Prefer mineflayer's testedVersions (newest first) for maximum compatibility
    for (let i = tested.length - 1; i >= 0; i--) {
        const id = tested[i];
        if (pcByName[id]?.version === protocol) {
            const check = checkVersionSupport(id);
            if (check.supported)
                return id;
        }
    }
    // Fallback to any non-snapshot PC release in minecraft-data with protocol definitions
    const pcVersions = minecraft_data_1.default.versions?.pc || [];
    for (const entry of pcVersions) {
        if (entry?.version !== protocol)
            continue;
        const name = String(entry.minecraftVersion || '');
        if (!name || /snapshot|pre|rc|\dw\d/i.test(name))
            continue;
        const check = checkVersionSupport(name);
        if (check.supported)
            return name;
    }
    return null;
}
/**
 * Non-fatal status ping used in Auto-Detect mode to catch unsupported future MC versions
 * before mineflayer throws inside its async connect_allowed callback.
 */
function probeServerVersion(host, port, timeoutMs = 5000) {
    return new Promise((resolve) => {
        let settled = false;
        const done = (result) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            resolve(result);
        };
        const timer = setTimeout(() => {
            done({ ok: false, reason: 'Status ping timed out' });
        }, timeoutMs);
        try {
            minecraft_protocol_1.default.ping({ host, port, closeTimeout: timeoutMs }, (err, response) => {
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
        }
        catch (err) {
            done({ ok: false, reason: err?.message || 'Status ping error' });
        }
    });
}
function classifyConnectionError(err, requestedVersion) {
    const code = String(err?.code || '');
    const rawMsg = String(err?.message || err || 'Connection error');
    const lower = rawMsg.toLowerCase();
    const latest = getLatestSupportedVersion();
    const oldest = getOldestSupportedVersion();
    const mfVer = getMineflayerVersion();
    if (lower.includes('is not supported') ||
        lower.includes('no data for version') ||
        lower.includes('unsupported protocol') ||
        lower.includes('unsupported version') ||
        lower.includes('unknown version') ||
        lower.includes('invalid version') ||
        lower.includes('invalid protocol')) {
        const versionNote = requestedVersion && requestedVersion !== 'auto'
            ? ` (requested: ${requestedVersion})`
            : '';
        return {
            fatal: true,
            message: `Unsupported Minecraft version${versionNote}. Installed mineflayer v${mfVer} supports ${oldest} – ${latest}. Update dependencies or install ViaVersion on the server. (${rawMsg})`,
        };
    }
    if (lower.includes('failed to verify username') ||
        lower.includes('invalid session') ||
        lower.includes('unverified username') ||
        lower.includes('online-mode')) {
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
