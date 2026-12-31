import React, { useState, useEffect } from 'react';
import { Play, History, Server, Key, Sparkles, AlertCircle, X, Square } from 'lucide-react';
import { removeRecentServer, clearAllRecentServers } from '../../utils/storage';

export interface BotLaunchConfig {
  username: string;
  serverIp: string;
  serverPort: number;
  authPassword?: string;
  version?: string;
  autoEat: boolean;
  antiAfk: boolean;
  autoAttack: boolean;
}

interface BotLauncherProps {
  recentBotNames: string[];
  recentServerIp: string;
  recentServerIps?: string[];
  serverAlert?: string | null;
  onLaunch: (config: BotLaunchConfig) => Promise<void>;
  isLaunching: boolean;
  onCancelLaunch?: () => void;
  onClose?: () => void;
  onRemoveServer?: (serverIp: string) => void;
  onClearServers?: () => void;
}

export const BotLauncher: React.FC<BotLauncherProps> = ({
  recentBotNames = [],
  recentServerIp = '',
  recentServerIps = [],
  serverAlert,
  onLaunch,
  isLaunching,
  onCancelLaunch,
  onClose,
  onRemoveServer,
  onClearServers,
}) => {
  const [username, setUsername] = useState(recentBotNames[0] || 'Bot');

  // Only pre-fill address if user actually saved one (no legacy localhost or hardcoded dummy defaults)
  const initialAddress = (recentServerIp && !recentServerIp.toLowerCase().startsWith('localhost'))
    ? recentServerIp
    : '';
  const [serverAddress, setServerAddress] = useState(initialAddress);
  const [authPassword, setAuthPassword] = useState('');
  const [version, setVersion] = useState('auto');
  const [versionInfo, setVersionInfo] = useState<{
    mineflayerVersion?: string;
    latestSupportedVersion: string;
    oldestSupportedVersion: string;
    versions: Array<{ id: string; protocol: number | null; isLatest: boolean }>;
  }>({
    latestSupportedVersion: '26.1',
    oldestSupportedVersion: '1.8.8',
    versions: [
      { id: '26.1', protocol: 775, isLatest: true },
      { id: '1.21.11', protocol: 774, isLatest: false },
      { id: '1.21.9', protocol: 773, isLatest: false },
      { id: '1.21.8', protocol: 772, isLatest: false },
      { id: '1.21.6', protocol: 771, isLatest: false },
      { id: '1.21.5', protocol: 770, isLatest: false },
      { id: '1.21.4', protocol: 769, isLatest: false },
      { id: '1.21.3', protocol: 768, isLatest: false },
      { id: '1.21.1', protocol: 767, isLatest: false },
      { id: '1.20.6', protocol: 766, isLatest: false },
      { id: '1.20.4', protocol: 765, isLatest: false },
      { id: '1.20.2', protocol: 764, isLatest: false },
      { id: '1.20.1', protocol: 763, isLatest: false },
      { id: '1.19.4', protocol: 762, isLatest: false },
      { id: '1.19.3', protocol: 761, isLatest: false },
      { id: '1.19.2', protocol: 760, isLatest: false },
      { id: '1.19', protocol: 759, isLatest: false },
      { id: '1.18.2', protocol: 758, isLatest: false },
      { id: '1.17.1', protocol: 756, isLatest: false },
      { id: '1.16.5', protocol: 754, isLatest: false },
      { id: '1.15.2', protocol: 578, isLatest: false },
      { id: '1.14.4', protocol: 498, isLatest: false },
      { id: '1.13.2', protocol: 404, isLatest: false },
      { id: '1.12.2', protocol: 340, isLatest: false },
      { id: '1.11.2', protocol: 316, isLatest: false },
      { id: '1.10.2', protocol: 210, isLatest: false },
      { id: '1.9.4', protocol: 110, isLatest: false },
      { id: '1.8.8', protocol: 47, isLatest: false },
    ],
  });
  const [autoEat, setAutoEat] = useState(true);
  const [antiAfk, setAntiAfk] = useState(true);
  const [autoAttack, setAutoAttack] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Compile list of recent server IPs (only real servers saved from now on)
  const [serverList, setServerList] = useState<string[]>(() => {
    const list = recentServerIps.length > 0
      ? recentServerIps
      : (recentServerIp ? [recentServerIp] : []);
    return list.filter(ip => ip && !ip.toLowerCase().startsWith('localhost'));
  });

  useEffect(() => {
    const list = recentServerIps.length > 0
      ? recentServerIps
      : (recentServerIp ? [recentServerIp] : []);
    setServerList(list.filter(ip => ip && !ip.toLowerCase().startsWith('localhost')));
  }, [recentServerIps, recentServerIp]);

  // Load supported Minecraft versions directly from the installed backend library
  useEffect(() => {
    let active = true;
    const baseUrl = (import.meta.env.VITE_BACKEND_URL || window.location.origin).replace(/\/+$/, '');
    fetch(`${baseUrl}/api/versions`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data || !Array.isArray(data.versions) || data.versions.length === 0) return;
        setVersionInfo(data);
      })
      .catch(() => {
        // Fallback list already covers installed mineflayer testedVersions
      });
    return () => {
      active = false;
    };
  }, []);

  const handleRemoveServer = (ipToRemove: string) => {
    const updated = serverList.filter(ip => ip.toLowerCase() !== ipToRemove.toLowerCase());
    setServerList(updated);
    if (serverAddress.toLowerCase() === ipToRemove.toLowerCase()) {
      setServerAddress(updated[0] || '');
    }
    if (onRemoveServer) {
      onRemoveServer(ipToRemove);
    } else {
      removeRecentServer(ipToRemove);
    }
  };

  const handleClearAllServers = () => {
    setServerList([]);
    setServerAddress('');
    if (onClearServers) {
      onClearServers();
    } else {
      clearAllRecentServers();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim()) {
      setError('Please provide a Minecraft username for the bot.');
      return;
    }
    if (!serverAddress.trim()) {
      setError('Please provide a Minecraft server IP address.');
      return;
    }

    // Clean and parse host and port
    let raw = serverAddress.trim().replace(/^[a-zA-Z]+:\/\//, '').replace(/\/.*$/, '').trim();
    let host = raw;
    let port = 25565;

    if (raw.includes(':')) {
      const lastColon = raw.lastIndexOf(':');
      const candidateHost = raw.substring(0, lastColon).replace(/^\[|\]$/g, '').trim();
      const candidatePort = parseInt(raw.substring(lastColon + 1).trim(), 10);
      if (!isNaN(candidatePort) && candidatePort > 0 && candidatePort <= 65535) {
        host = candidateHost;
        port = candidatePort;
      }
    }

    try {
      setError(null);
      await onLaunch({
        username: username.trim(),
        serverIp: host,
        serverPort: port,
        authPassword: authPassword.trim() || undefined,
        version: (version && version !== 'auto') ? version : undefined,
        autoEat,
        antiAfk,
        autoAttack,
      });
    } catch (err: any) {
      setError(err?.message || 'Failed to spawn bot. Check server IP or logs.');
    }
  };

  return (
    <div className="mc-panel p-4 sm:p-6 border-2 border-mc-border shadow-2xl relative min-w-0">
      <div className="flex items-center justify-between gap-2 border-b border-mc-border pb-3 sm:pb-4 mb-4 sm:mb-5">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="w-9 h-9 sm:w-10 sm:h-10 bg-mc-green/20 border border-mc-green/40 flex items-center justify-center rounded shrink-0">
            <Sparkles className="w-4 h-4 sm:w-5 sm:h-5 text-mc-green" />
          </div>
          <div className="min-w-0">
            <h3 className="font-pixel text-xs sm:text-sm text-slate-100 leading-relaxed">Spawn Minecraft Bot</h3>
            <p className="text-[11px] sm:text-xs text-slate-400 font-mono">Cracked / Offline Server Session</p>
          </div>
        </div>

        {onClose && (
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 font-pixel text-xs px-2 py-1"
          >
            ✕
          </button>
        )}
      </div>

      {(error || serverAlert) && (
        <div className="mb-4 p-3 bg-red-950/70 border border-red-600/80 rounded flex items-start gap-2.5 text-xs text-red-200 font-mono">
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <div className="flex-1">
            <span className="font-semibold block text-red-300 font-pixel text-[11px] mb-0.5">
              SERVER OFFLINE / CONNECTION ALERT:
            </span>
            <span>{error || serverAlert}</span>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Bot Username with Last 3 Used Pills */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs font-mono uppercase text-slate-300">
              Bot Username
            </label>
            {recentBotNames.length > 0 && (
              <span className="text-[11px] font-mono text-slate-400 flex items-center gap-1">
                <History className="w-3 h-3 text-slate-400" /> Recent Names:
              </span>
            )}
          </div>

          {/* Quick Select Pills for Last 3 Usernames */}
          {recentBotNames.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-2">
              {recentBotNames.map((name) => (
                <button
                  type="button"
                  key={name}
                  onClick={() => setUsername(name)}
                  className={`px-2.5 py-1 text-xs font-mono rounded border transition-colors ${
                    username === name
                      ? 'bg-mc-green/20 border-mc-green text-mc-green font-bold'
                      : 'bg-[#14151b] border-mc-border text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {name}
                </button>
              ))}
            </div>
          )}

          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="e.g. Nilesh_AFK"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="w-full bg-[#121318] border border-mc-border px-3 py-2.5 sm:py-2 text-base sm:text-sm text-slate-100 rounded focus:border-mc-green focus:outline-none font-mono"
          />
        </div>

        {/* Server IP Address with Recent Servers Quick-Select */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs font-mono uppercase text-slate-300">
              Server IP & Port
            </label>
            {serverList.length > 0 && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono text-slate-400 flex items-center gap-1">
                  <History className="w-3 h-3 text-slate-400" /> Recent:
                </span>
                <button
                  type="button"
                  onClick={handleClearAllServers}
                  className="text-[10px] font-mono text-red-400 hover:text-red-300 transition-colors cursor-pointer"
                  title="Clear all saved server addresses"
                >
                  [Clear]
                </button>
              </div>
            )}
          </div>

          {/* Quick Select Pills for Recent Server Addresses with Delete Button */}
          {serverList.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-2">
              {serverList.map((addr) => (
                <div
                  key={addr}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono rounded border transition-colors max-w-full min-w-0 ${
                    serverAddress === addr
                      ? 'bg-mc-diamond/20 border-mc-diamond text-mc-diamond font-bold'
                      : 'bg-[#14151b] border-mc-border text-slate-300 hover:border-slate-500'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setServerAddress(addr)}
                    className="cursor-pointer truncate min-w-0"
                  >
                    {addr}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveServer(addr);
                    }}
                    className="text-slate-500 hover:text-red-400 p-1 rounded hover:bg-red-950/50 transition-colors ml-0.5 cursor-pointer shrink-0"
                    title={`Delete ${addr}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="relative">
            <input
              type="text"
              value={serverAddress}
              onChange={(e) => setServerAddress(e.target.value)}
              placeholder="play.example.com:25565"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className="w-full bg-[#121318] border border-mc-border pl-3 pr-9 py-2.5 sm:py-2 text-base sm:text-sm text-mc-diamond rounded focus:border-mc-diamond focus:outline-none font-mono"
            />
            <Server className="w-4 h-4 text-slate-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            Enter your server address. Defaults to port 25565 if omitted.
          </p>

        </div>

        {/* Optional AuthMe Password */}
        <div>
          <label className="block text-xs font-mono uppercase text-slate-300 mb-1">
            Auto-Login Password <span className="text-slate-500 font-normal lowercase">(optional for AuthMe)</span>
          </label>
          <div className="relative">
            <input
              type="password"
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              placeholder="/login <password>"
              className="w-full bg-[#121318] border border-mc-border pl-3 pr-9 py-2.5 sm:py-2 text-base sm:text-sm text-slate-100 rounded focus:border-mc-green focus:outline-none font-mono"
            />
            <Key className="w-4 h-4 text-slate-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>

        {/* Version Selection (populated dynamically from installed mineflayer) */}
        <div>
          <label className="block text-xs font-mono uppercase text-slate-300 mb-1">
            Minecraft Version
          </label>
          <select
            value={version}
            onChange={(e) => setVersion(e.target.value)}
            className="w-full bg-[#121318] border border-mc-border px-3 py-2.5 sm:py-2 text-base sm:text-xs text-slate-200 rounded focus:border-mc-green focus:outline-none font-mono cursor-pointer"
          >
            <option value="auto">⚡ Auto-Detect Server Version (Recommended)</option>
            {versionInfo.versions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.id}
                {v.isLatest ? ' (Latest Supported)' : ''}
                {v.protocol !== null ? ` — Protocol ${v.protocol}` : ''}
              </option>
            ))}
          </select>
          <p className="text-[11px] text-slate-500 mt-1">
            Supports Java {versionInfo.oldestSupportedVersion} – {versionInfo.latestSupportedVersion}
            {versionInfo.mineflayerVersion ? ` (mineflayer v${versionInfo.mineflayerVersion})` : ''}. Unsupported newer servers fail cleanly with an error instead of looping.
          </p>
        </div>

        {/* Initial AFK Modes Checkboxes */}
        <div className="p-3 bg-[#121318] border border-mc-border rounded space-y-2">
          <div className="text-[11px] font-mono uppercase text-slate-400 mb-2">
            Startup Automation Modes
          </div>

          <label className="flex items-center gap-2.5 py-0.5 text-xs text-slate-200 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoEat}
              onChange={(e) => setAutoEat(e.target.checked)}
              className="w-4 h-4 shrink-0 rounded bg-[#1a1b20] border-mc-border text-mc-green focus:ring-0"
            />
            <span>Auto-Eat (Feeds itself when hunger drops)</span>
          </label>

          <label className="flex items-center gap-2.5 py-0.5 text-xs text-slate-200 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={antiAfk}
              onChange={(e) => setAntiAfk(e.target.checked)}
              className="w-4 h-4 shrink-0 rounded bg-[#1a1b20] border-mc-border text-mc-green focus:ring-0"
            />
            <span>Anti-AFK (Micro head rotation and random sneak)</span>
          </label>

          <label className="flex items-center gap-2.5 py-0.5 text-xs text-slate-200 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoAttack}
              onChange={(e) => setAutoAttack(e.target.checked)}
              className="w-4 h-4 shrink-0 rounded bg-[#1a1b20] border-mc-border text-mc-green focus:ring-0"
            />
            <span>Auto-Attack (Mob Farm Clicker with weapon cooldown)</span>
          </label>
        </div>

        {error && (
          <div className="p-2.5 bg-red-950/60 border border-red-800 rounded text-xs text-red-300 font-mono flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="pt-2">
          {isLaunching ? (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <button
                type="button"
                disabled
                className="flex-1 mc-btn-green py-3.5 flex items-center justify-center gap-2 opacity-90 cursor-wait shadow-lg"
              >
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin shrink-0" />
                <span className="font-pixel text-[11px] sm:text-xs">Connecting Bot...</span>
              </button>
              {onCancelLaunch && (
                <button
                  type="button"
                  onClick={onCancelLaunch}
                  className="px-4 py-3.5 bg-red-950/90 hover:bg-red-900 border border-red-600/90 hover:border-red-500 text-red-200 font-pixel text-[11px] sm:text-xs rounded transition-all flex items-center justify-center gap-1.5 shadow-lg cursor-pointer hover:scale-[1.02] active:scale-[0.98]"
                  title="Cancel connecting and unlock launcher"
                >
                  <Square className="w-3.5 h-3.5 fill-current text-red-400 shrink-0" />
                  <span>Stop / Cancel</span>
                </button>
              )}
            </div>
          ) : (
            <button
              type="submit"
              className="w-full mc-btn-green py-3.5 flex items-center justify-center gap-2 cursor-pointer shadow-lg hover:scale-[1.01] active:scale-[0.99] transition-transform"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Spawn Bot Now</span>
            </button>
          )}
        </div>
      </form>
    </div>
  );
};
