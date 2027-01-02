import { execFile } from 'child_process';
import { DiscordNotifier } from './DiscordNotifier';

export interface BatteryReading {
  percentage: number;
  plugged: string; // e.g. 'UNPLUGGED' | 'PLUGGED_AC' | 'PLUGGED_USB' | 'PLUGGED_WIRELESS'
  status: string; // e.g. 'CHARGING' | 'DISCHARGING' | 'FULL' | 'NOT_CHARGING'
  temperature?: number; // Celsius
  health?: string;
}

export interface BatteryMonitorConfig {
  enabled: boolean;
  lowPercent: number; // default 10
  highPercent: number; // default 85 (0 disables)
  maxTempC: number; // default 42 (0 disables)
  intervalMs: number; // default 3 minutes
}

const LOW_COOLDOWN_MS = 30 * 60 * 1000;
const HIGH_COOLDOWN_MS = 60 * 60 * 1000;
const HOT_COOLDOWN_MS = 20 * 60 * 1000;

function parseBoundedInt(raw: string | undefined, fallback: number, min: number, max: number, allowZero = false): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = parseInt(raw.trim(), 10);
  if (!Number.isFinite(n)) return fallback;
  if (allowZero && n === 0) return 0;
  return Math.max(min, Math.min(max, n));
}

function isChargingOrPlugged(reading: BatteryReading): boolean {
  const plugged = String(reading.plugged || '').toUpperCase();
  const status = String(reading.status || '').toUpperCase();
  if (plugged.startsWith('PLUGGED')) return true;
  if (status === 'CHARGING' || status === 'FULL') return true;
  return false;
}

export type BatteryReader = () => Promise<BatteryReading | null>;

const defaultTermuxReader: BatteryReader = () =>
  new Promise((resolve) => {
    execFile(
      'termux-battery-status',
      [],
      { timeout: 5000, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        try {
          const parsed = JSON.parse(stdout);
          if (typeof parsed?.percentage !== 'number' || !Number.isFinite(parsed.percentage)) {
            resolve(null);
            return;
          }
          resolve({
            percentage: Math.round(parsed.percentage),
            plugged: String(parsed.plugged || 'UNKNOWN'),
            status: String(parsed.status || 'UNKNOWN'),
            temperature:
              typeof parsed.temperature === 'number' && Number.isFinite(parsed.temperature)
                ? Math.round(parsed.temperature * 10) / 10
                : undefined,
            health: parsed.health ? String(parsed.health) : undefined,
          });
        } catch {
          resolve(null);
        }
      }
    );
  });

/**
 * Optional zero-dependency Termux battery & temperature monitor (~0 MB extra RAM).
 * Uses `termux-battery-status` (from `termux-api` + Termux:API companion app).
 * Auto-skips cleanly on PC/Docker/cloud when not running on Android/Termux.
 */
export class BatteryMonitor {
  private static instance: BatteryMonitor;
  private timer: NodeJS.Timeout | null = null;
  private lastReading: BatteryReading | null = null;
  private consecutiveFailures = 0;
  private discord: DiscordNotifier;
  private readBattery: BatteryReader;

  constructor(discord?: DiscordNotifier, readBattery?: BatteryReader) {
    this.discord = discord || DiscordNotifier.getInstance();
    this.readBattery = readBattery || defaultTermuxReader;
  }

  public static getInstance(): BatteryMonitor {
    if (!BatteryMonitor.instance) {
      BatteryMonitor.instance = new BatteryMonitor();
    }
    return BatteryMonitor.instance;
  }

  public static loadConfig(env: NodeJS.ProcessEnv = process.env): BatteryMonitorConfig {
    const rawEnabled = (env.BATTERY_ALERT_ENABLED || '').trim().toLowerCase();
    const enabled = !(rawEnabled === 'false' || rawEnabled === '0' || rawEnabled === 'no');
    const intervalMin = parseBoundedInt(env.BATTERY_CHECK_INTERVAL_MIN, 3, 1, 30);

    return {
      enabled,
      lowPercent: parseBoundedInt(env.BATTERY_LOW_PERCENT, 10, 5, 50),
      highPercent: parseBoundedInt(env.BATTERY_HIGH_PERCENT, 85, 50, 100, true),
      maxTempC: parseBoundedInt(env.BATTERY_MAX_TEMP_C, 42, 30, 65, true),
      intervalMs: intervalMin * 60 * 1000,
    };
  }

  public getLastReading(): BatteryReading | null {
    return this.lastReading;
  }

  public start(isTermuxOrAndroid: boolean): void {
    this.stop();
    const cfg = BatteryMonitor.loadConfig();
    if (!cfg.enabled) return;

    const force = (process.env.BATTERY_ALERT_FORCE || '').trim().toLowerCase() === 'true';
    if (!isTermuxOrAndroid && !force) return;

    console.log(
      `[Battery] Termux monitor enabled (low <= ${cfg.lowPercent}%` +
        `${cfg.highPercent > 0 ? `, high >= ${cfg.highPercent}%` : ''}` +
        `${cfg.maxTempC > 0 ? `, temp >= ${cfg.maxTempC}°C` : ''}, every ${Math.round(cfg.intervalMs / 60000)}m).`
    );

    void this.checkOnce(cfg);
    this.timer = setInterval(() => {
      void this.checkOnce(BatteryMonitor.loadConfig());
    }, cfg.intervalMs);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async checkOnce(cfg: BatteryMonitorConfig = BatteryMonitor.loadConfig()): Promise<{
    reading: BatteryReading | null;
    alerts: string[];
  }> {
    const alerts: string[] = [];
    if (!cfg.enabled) return { reading: null, alerts };

    const reading = await this.readBattery();
    if (!reading) {
      this.consecutiveFailures++;
      if (this.consecutiveFailures === 3 && this.timer) {
        console.warn(
          '[Battery] termux-battery-status unavailable — stopping monitor. Install termux-api package + Termux:API app (same source as Termux) to enable phone battery Discord alerts.'
        );
        this.stop();
      }
      return { reading: null, alerts };
    }

    this.consecutiveFailures = 0;
    this.lastReading = reading;

    const plugged = isChargingOrPlugged(reading);
    const tempStr = reading.temperature !== undefined ? `${reading.temperature}°C` : 'N/A';
    const baseFields = [
      { name: 'Battery', value: `${reading.percentage}%`, inline: true },
      { name: 'Power', value: plugged ? 'Charging / Plugged' : 'On Battery', inline: true },
      { name: 'Temperature', value: tempStr, inline: true },
    ];

    // 1. Low battery reminder (urgent @everyone only when discharging/unplugged; repeats every 30m until plugged in)
    if (!plugged && reading.percentage <= cfg.lowPercent) {
      if (this.discord.isConfigured()) {
        const res = await this.discord.send({
          kind: 'battery_low',
          slotId: 'device',
          botUsername: 'Host Phone',
          title: `Low Battery (${reading.percentage}%) — Plug In Now`,
          description: `Your Termux host phone dropped to **${reading.percentage}%** while unplugged. Plug it in soon or CraftBot will disconnect when the phone powers off.`,
          fields: baseFields,
          urgent: true,
          cooldownKey: 'device:battery_low',
          cooldownMs: LOW_COOLDOWN_MS,
        });
        if (res.sent) alerts.push('battery_low');
      }
    } else if (plugged || reading.percentage >= cfg.lowPercent + 5) {
      this.discord.resetCooldown('device:battery_low');
    }

    // 2. High charge unplug reminder (protects old batteries from sitting at 100%; repeats every 60m while plugged in)
    if (cfg.highPercent > 0 && plugged && reading.percentage >= cfg.highPercent) {
      if (this.discord.isConfigured()) {
        const res = await this.discord.send({
          kind: 'battery_high',
          slotId: 'device',
          botUsername: 'Host Phone',
          title: `Charged to ${reading.percentage}% — Unplug to Protect Battery`,
          description: `Your host phone reached **${reading.percentage}%** while plugged in. Unplugging avoids keeping an old battery sitting at 100% and helps prevent swelling.`,
          fields: baseFields,
          urgent: false,
          cooldownKey: 'device:battery_high',
          cooldownMs: HIGH_COOLDOWN_MS,
        });
        if (res.sent) alerts.push('battery_high');
      }
    } else if (!plugged || (cfg.highPercent > 0 && reading.percentage <= cfg.highPercent - 5)) {
      this.discord.resetCooldown('device:battery_high');
    }

    // 3. Overheating warning (urgent @everyone regardless of charging state; repeats every 20m while hot)
    if (cfg.maxTempC > 0 && reading.temperature !== undefined && reading.temperature >= cfg.maxTempC) {
      if (this.discord.isConfigured()) {
        const res = await this.discord.send({
          kind: 'battery_hot',
          slotId: 'device',
          botUsername: 'Host Phone',
          title: `Overheating Warning (${reading.temperature}°C)`,
          description: `Your host phone battery reached **${reading.temperature}°C** (threshold: ${cfg.maxTempC}°C). Remove the case, unplug if charging, and let it cool down.`,
          fields: baseFields,
          urgent: true,
          cooldownKey: 'device:battery_hot',
          cooldownMs: HOT_COOLDOWN_MS,
        });
        if (res.sent) alerts.push('battery_hot');
      }
    } else if (
      reading.temperature === undefined ||
      (cfg.maxTempC > 0 && reading.temperature <= cfg.maxTempC - 3)
    ) {
      this.discord.resetCooldown('device:battery_hot');
    }

    return { reading, alerts };
  }
}
