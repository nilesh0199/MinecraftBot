export type DiscordAlertKind =
  | 'online'
  | 'reconnecting'
  | 'offline_timeout'
  | 'ram_refresh'
  | 'fatal_error'
  | 'low_hp'
  | 'low_food'
  | 'death'
  | 'stopped'
  | 'owner_changed'
  | 'mention'
  | 'battery_low'
  | 'battery_high'
  | 'battery_hot'
  | 'test';

export interface DiscordAlertPayload {
  kind: DiscordAlertKind;
  slotId?: string;
  botUsername: string;
  serverLabel?: string;
  ownerIgn?: string;
  title: string;
  description?: string;
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
  urgent?: boolean;
  cooldownKey?: string;
  cooldownMs?: number;
}

const DISCORD_WEBHOOK_REGEX =
  /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/i;

const COLOR_MAP: Record<DiscordAlertKind, number> = {
  online: 0x22c55e,
  reconnecting: 0xf59e0b,
  offline_timeout: 0xef4444,
  ram_refresh: 0x3b82f6,
  fatal_error: 0xef4444,
  low_hp: 0xef4444,
  low_food: 0xf59e0b,
  death: 0xb91c1c,
  stopped: 0x64748b,
  owner_changed: 0xa855f7,
  mention: 0x06b6d4,
  battery_low: 0xef4444,
  battery_high: 0x3b82f6,
  battery_hot: 0xb91c1c,
  test: 0x22c55e,
};

const EMOJI_MAP: Record<DiscordAlertKind, string> = {
  online: '🟢',
  reconnecting: '🟠',
  offline_timeout: '🔴',
  ram_refresh: '🧹',
  fatal_error: '🚨',
  low_hp: '❤️',
  low_food: '🍗',
  death: '💀',
  stopped: '👋',
  owner_changed: '👑',
  mention: '💬',
  battery_low: '🪫',
  battery_high: '🔌',
  battery_hot: '🌡️',
  test: '✅',
};

function truncate(text: string, max: number): string {
  const str = String(text ?? '');
  return str.length > max ? `${str.slice(0, max - 1)}…` : str;
}

/**
 * Lightweight one-way Discord Webhook notifier (zero external packages, ~0 MB extra RAM).
 * Reads DISCORD_WEBHOOK_URL and DISCORD_RELAY_MENTIONS from env.
 * Sends @everyone on urgent alerts (death, low HP, fatal errors, ban, offline timeout)
 * while strictly blocking @everyone/@here on non-urgent alerts and player chat mentions.
 * Never logs the secret webhook URL.
 */
export class DiscordNotifier {
  private static instance: DiscordNotifier;
  private cooldowns: Map<string, number> = new Map();

  public static getInstance(): DiscordNotifier {
    if (!DiscordNotifier.instance) {
      DiscordNotifier.instance = new DiscordNotifier();
    }
    return DiscordNotifier.instance;
  }

  public getWebhookUrl(): string | null {
    const raw = (process.env.DISCORD_WEBHOOK_URL || '').trim();
    if (!raw) return null;
    if (!DISCORD_WEBHOOK_REGEX.test(raw)) return null;
    return raw;
  }

  public isConfigured(): boolean {
    return this.getWebhookUrl() !== null;
  }

  public isMentionRelayEnabled(): boolean {
    const raw = (process.env.DISCORD_RELAY_MENTIONS || '').trim().toLowerCase();
    if (raw === 'false' || raw === '0' || raw === 'no') return false;
    return true;
  }

  public shouldRelayReconnectAttempt(attempt: number): boolean {
    if (attempt <= 1) return true;
    if (attempt === 5) return true;
    return attempt > 0 && attempt % 10 === 0;
  }

  public resetCooldown(cooldownKey: string) {
    this.cooldowns.delete(cooldownKey);
  }

  public notify(payload: DiscordAlertPayload): void {
    void this.send(payload);
  }

  public async send(payload: DiscordAlertPayload): Promise<{ sent: boolean; status?: number; reason?: string }> {
    const webhookUrl = this.getWebhookUrl();
    if (!webhookUrl) {
      return { sent: false, reason: 'DISCORD_WEBHOOK_URL not configured or invalid' };
    }

    if (payload.cooldownKey && payload.cooldownMs && payload.cooldownMs > 0) {
      const now = Date.now();
      const lastSent = this.cooldowns.get(payload.cooldownKey) || 0;
      if (now - lastSent < payload.cooldownMs) {
        return { sent: false, reason: 'cooldown' };
      }
      this.cooldowns.set(payload.cooldownKey, now);
    }

    const slotLabel =
      payload.slotId === 'bot_2'
        ? 'Slot 2'
        : payload.slotId === 'bot_1'
        ? 'Slot 1'
        : payload.slotId === 'device'
        ? 'Phone'
        : 'CraftBot';
    const botName = (payload.botUsername || 'Unknown').trim();
    const username = truncate(`${slotLabel} · ${botName}`, 80);
    const emoji = EMOJI_MAP[payload.kind] || 'ℹ️';
    const fullTitle = truncate(`${emoji} ${botName} — ${payload.title}`, 256);

    // Always include core context fields inside every embed so nothing is lost when Discord groups messages or on push banners
    const coreFields: Array<{ name: string; value: string; inline: boolean }> =
      payload.slotId === 'device'
        ? [{ name: 'Device', value: `\`${botName}\``, inline: true }]
        : [{ name: 'Bot', value: `\`${botName}\` (${slotLabel})`, inline: true }];
    if (payload.serverLabel) {
      coreFields.push({ name: 'Server', value: `\`${payload.serverLabel}\``, inline: true });
    }
    if (payload.ownerIgn) {
      coreFields.push({ name: 'Controller', value: `\`${payload.ownerIgn}\``, inline: true });
    }

    const existingNames = new Set(coreFields.map((f) => f.name.toLowerCase()));
    const mergedFields = [
      ...coreFields,
      ...(payload.fields || []).filter((f) => !existingNames.has(f.name.toLowerCase())),
    ];

    const pingEveryone = Boolean(payload.urgent);
    const body: Record<string, any> = {
      username,
      // Only allow @everyone on urgent system alerts; block all mentions on routine alerts and player chat relays
      allowed_mentions: pingEveryone ? { parse: ['everyone'] } : { parse: [] },
      embeds: [
        {
          title: fullTitle,
          description: payload.description ? truncate(payload.description, 1500) : undefined,
          color: COLOR_MAP[payload.kind] ?? 0x3b82f6,
          fields: mergedFields.slice(0, 12).map((f) => ({
            name: truncate(f.name, 128),
            value: truncate(f.value, 512),
            inline: Boolean(f.inline),
          })),
          timestamp: new Date().toISOString(),
          footer: {
            text: payload.serverLabel
              ? truncate(`CraftBot 24/7 • ${slotLabel} • ${payload.serverLabel}`, 128)
              : `CraftBot 24/7 • ${slotLabel}`,
          },
        },
      ],
    };

    if (pingEveryone) {
      body.content = '@everyone';
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (res.status === 429) {
        console.warn('[Discord] Webhook rate-limited (HTTP 429). Alert skipped.');
        return { sent: false, status: 429, reason: 'rate_limited' };
      }

      if (!res.ok) {
        console.warn(`[Discord] Webhook returned HTTP ${res.status}.`);
        return { sent: false, status: res.status, reason: `http_${res.status}` };
      }

      return { sent: true, status: res.status };
    } catch (err: any) {
      console.warn('[Discord] Failed to deliver webhook alert:', err?.name === 'AbortError' ? 'timeout' : (err?.message || err));
      return { sent: false, reason: err?.name === 'AbortError' ? 'timeout' : 'network_error' };
    } finally {
      clearTimeout(timeout);
    }
  }
}
