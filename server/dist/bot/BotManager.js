"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BotManager = void 0;
const BotInstance_1 = require("./BotInstance");
const validator_1 = require("../security/validator");
const watchdog_1 = require("../security/watchdog");
const slotStorage_1 = require("../storage/slotStorage");
const MAX_GLOBAL_BOTS = 10;
const rateLimiter = new validator_1.RateLimiter();
class BotManager {
    bots = new Map();
    io;
    watchdog = watchdog_1.MemoryWatchdog.getInstance();
    slotStorage = slotStorage_1.SlotStorage.getInstance();
    constructor(io) {
        this.io = io;
        this.setupProcessExitHandlers();
        this.setupMemoryWatchdog();
        this.autoResumeActiveSlots();
    }
    getBot(slotOrUserId) {
        return this.bots.get(slotOrUserId);
    }
    findBotByOwner(ownerIgn) {
        if (!ownerIgn)
            return undefined;
        const lower = ownerIgn.toLowerCase();
        for (const bot of this.bots.values()) {
            if (bot.config.ownerIgn && bot.config.ownerIgn.toLowerCase() === lower) {
                return bot;
            }
        }
        return undefined;
    }
    getActiveBotsCount() {
        return this.bots.size;
    }
    /**
     * Automatically resume any configured active bot slots on server boot / cold wake
     */
    autoResumeActiveSlots() {
        try {
            const allSlots = this.slotStorage.getAllSlots();
            const slots = ['bot_1', 'bot_2'];
            let staggerMs = 0;
            for (const slotId of slots) {
                const slotData = allSlots[slotId];
                if (slotData && slotData.isActive && slotData.config) {
                    const currentDelay = staggerMs;
                    staggerMs += 4000;
                    setTimeout(() => {
                        console.log(`[BotManager] Auto-resuming active slot ${slotId} (${slotData.config.username} -> ${slotData.config.serverIp}:${slotData.config.serverPort})...`);
                        try {
                            this.spawnInternal(slotId, slotData.config);
                        }
                        catch (e) {
                            console.error(`[BotManager] Failed to auto-resume ${slotId}:`, e);
                        }
                    }, currentDelay);
                }
            }
        }
        catch (err) {
            console.error('[BotManager] Error in autoResumeActiveSlots:', err);
        }
    }
    /**
     * Keep-Alive Check triggered by UptimeRobot pings to revive dropped bots autonomously
     */
    checkAndReviveSlots() {
        const slots = ['bot_1', 'bot_2'];
        const allSlots = this.slotStorage.getAllSlots();
        let staggerMs = 0;
        for (const slotId of slots) {
            const slotData = allSlots[slotId];
            if (slotData && slotData.isActive && slotData.config) {
                const currentDelay = staggerMs;
                staggerMs += 4000;
                const existing = this.bots.get(slotId);
                if (!existing) {
                    setTimeout(() => {
                        console.log(`[BotManager Keep-Alive] Slot ${slotId} is marked active but missing instance. Reviving now...`);
                        try {
                            this.spawnInternal(slotId, slotData.config);
                        }
                        catch (e) {
                            console.error(`[BotManager Keep-Alive] Failed to revive ${slotId}:`, e);
                        }
                    }, currentDelay);
                }
                // If an instance already exists, do not forcefully restart it here.
                // BotInstance manages its own calibrated exponential backoff and teardown window
                // without creating rapid connection storms against the Minecraft server proxy.
            }
        }
        return {
            slots: {
                bot_1: this.getSlotSummary('bot_1'),
                bot_2: this.getSlotSummary('bot_2'),
            },
        };
    }
    /**
     * Get brief status summary of a slot
     */
    getSlotSummary(slotId) {
        const bot = this.bots.get(slotId);
        if (bot) {
            return bot.getState();
        }
        const stored = this.slotStorage.getSlot(slotId);
        return {
            slotId,
            status: 'offline',
            username: stored.config?.username || (slotId === 'bot_1' ? 'Bot 1' : 'Bot 2'),
            serverIp: stored.config?.serverIp || '',
            serverPort: stored.config?.serverPort || 25565,
            ownerIgn: stored.config?.ownerIgn || '',
            isActive: stored.isActive,
        };
    }
    /**
     * Get states for all slots (used for initial connection handshake)
     */
    getAllSlotsState() {
        return {
            bot_1: this.getSlotSummary('bot_1'),
            bot_2: this.getSlotSummary('bot_2'),
        };
    }
    /**
     * Internal spawn method
     */
    spawnInternal(slotOrUserId, config) {
        const botInstance = new BotInstance_1.BotInstance(slotOrUserId, config, this.io);
        botInstance.onOwnerChanged = (newOwner) => {
            console.log(`[BotManager] Bot owner updated for ${slotOrUserId}: ${newOwner}`);
            if (slotOrUserId === 'bot_1' || slotOrUserId === 'bot_2') {
                const stored = this.slotStorage.getSlot(slotOrUserId);
                if (stored?.config) {
                    this.slotStorage.setSlotConfig(slotOrUserId, { ...stored.config, ownerIgn: newOwner }, stored.isActive);
                }
            }
        };
        botInstance.onUsernameChanged = (newUsername) => {
            console.log(`[BotManager] Bot username updated for ${slotOrUserId}: ${newUsername}`);
        };
        this.bots.set(slotOrUserId, botInstance);
        botInstance.start(true);
        return botInstance;
    }
    startBot(slotOrUserId, config) {
        // 1. Rate Limiting: 1 spawn request every 4 seconds per slot
        const rateLimitKey = `spawn:${slotOrUserId}`;
        if (!rateLimiter.isAllowed(rateLimitKey, 1, 4000)) {
            return {
                success: false,
                error: 'Please wait a moment before restarting this bot.',
            };
        }
        // 2. Global Bot Limit
        if (!this.bots.has(slotOrUserId) && this.bots.size >= MAX_GLOBAL_BOTS) {
            return {
                success: false,
                error: `Server has reached the maximum capacity of ${MAX_GLOBAL_BOTS} simultaneous bots.`,
            };
        }
        // Stop existing bot for this slot if currently running
        const existing = this.bots.get(slotOrUserId);
        if (existing) {
            existing.stop();
            this.bots.delete(slotOrUserId);
        }
        // Persist active configuration to disk
        if (slotOrUserId === 'bot_1' || slotOrUserId === 'bot_2') {
            this.slotStorage.setSlotConfig(slotOrUserId, config, true);
        }
        try {
            this.spawnInternal(slotOrUserId, config);
            return { success: true };
        }
        catch (err) {
            return { success: false, error: err?.message || 'Failed to initialize bot process.' };
        }
    }
    stopBot(slotOrUserId) {
        // Persist stopped state
        if (slotOrUserId === 'bot_1' || slotOrUserId === 'bot_2') {
            this.slotStorage.setSlotActive(slotOrUserId, false);
        }
        const existing = this.bots.get(slotOrUserId);
        if (existing) {
            existing.isExplicitlyStopped = true;
            existing.stop();
            this.bots.delete(slotOrUserId);
        }
    }
    async stopBotAsync(slotOrUserId, reasonLabel) {
        if (slotOrUserId === 'bot_1' || slotOrUserId === 'bot_2') {
            this.slotStorage.setSlotActive(slotOrUserId, false);
        }
        const existing = this.bots.get(slotOrUserId);
        if (existing) {
            existing.isExplicitlyStopped = true;
            const p = existing.stop(reasonLabel);
            this.bots.delete(slotOrUserId);
            await Promise.race([p, new Promise((resolve) => setTimeout(resolve, 3000))]);
        }
    }
    getWidgetStatus() {
        const summarize = (slotId) => {
            const bot = this.bots.get(slotId);
            if (!bot) {
                const stored = this.slotStorage.getSlot(slotId);
                return {
                    slotId,
                    visualState: 'offline',
                    status: 'offline',
                    username: stored.config?.username || (slotId === 'bot_1' ? 'Slot 1' : 'Slot 2'),
                    health: 0,
                    food: 0,
                    uptimeSeconds: 0,
                    reason: stored.config ? 'Tap START' : 'Open UI',
                    hasSavedConfig: Boolean(stored.config),
                };
            }
            const st = bot.getState();
            const hp = typeof st.health === 'number' ? Math.round(st.health) : 0;
            const food = typeof st.food === 'number' ? Math.round(st.food) : 0;
            let visualState = 'offline';
            let reason = '';
            if (st.status === 'error') {
                visualState = 'action';
                reason = String(st.error || 'Error');
            }
            else if (st.status === 'connecting') {
                visualState = 'loading';
                reason = st.retryInfo?.isNightSkip ? 'Night Skip' : 'Joining…';
            }
            else if (st.status === 'online') {
                if (hp <= 0) {
                    visualState = 'action';
                    reason = 'Dead (0 HP)';
                }
                else if (hp <= 6) {
                    visualState = 'action';
                    reason = `Low HP (${hp})`;
                }
                else if (food <= 6) {
                    visualState = 'action';
                    reason = `Low Food (${food})`;
                }
                else {
                    visualState = 'online';
                    reason = `${st.ping ?? 0}ms`;
                }
            }
            else {
                visualState = 'offline';
                reason = st.error ? 'Stopped' : 'Tap START';
            }
            return {
                slotId,
                visualState,
                status: st.status,
                username: st.username || (slotId === 'bot_1' ? 'Slot 1' : 'Slot 2'),
                health: hp,
                food,
                uptimeSeconds: st.uptimeSeconds || 0,
                reason,
                hasSavedConfig: true,
            };
        };
        return {
            bot_1: summarize('bot_1'),
            bot_2: summarize('bot_2'),
            timestamp: Date.now(),
        };
    }
    updateOwnerIgn(newOwner, slotId) {
        const validation = validator_1.SecurityValidator.validateUsername(newOwner);
        if (!validation.valid || !validation.sanitized) {
            return { success: false, error: validation.error || 'Invalid Minecraft username.' };
        }
        const clean = validation.sanitized;
        const targets = slotId ? [slotId] : ['bot_1', 'bot_2'];
        for (const id of targets) {
            const bot = this.bots.get(id);
            if (bot) {
                bot.setOwnerIgn(clean);
            }
            else {
                const stored = this.slotStorage.getSlot(id);
                if (stored?.config) {
                    this.slotStorage.setSlotConfig(id, { ...stored.config, ownerIgn: clean }, stored.isActive);
                }
                this.io.to(id).emit('owner-updated', { slotId: id, newOwner: clean });
            }
        }
        return { success: true, ownerIgn: clean };
    }
    startSavedSlot(slotId) {
        const stored = this.slotStorage.getSlot(slotId);
        if (!stored?.config) {
            return { success: false, error: 'No saved config — open UI to set server IP.' };
        }
        return this.startBot(slotId, stored.config);
    }
    async stopAll(reasonLabel) {
        console.log(`[BotManager] Gracefully shutting down ${this.bots.size} active bots...`);
        const tasks = [];
        for (const [_, bot] of this.bots.entries()) {
            try {
                tasks.push(bot.stop(reasonLabel));
            }
            catch (e) { }
        }
        this.bots.clear();
        await Promise.race([
            Promise.allSettled(tasks),
            new Promise((resolve) => setTimeout(resolve, 3000)),
        ]);
    }
    setupMemoryWatchdog() {
        this.watchdog.start(() => {
            console.warn(`[BotManager] Emergency memory reclamation triggered! Stopping oldest bot to prevent OOM crash.`);
            if (this.bots.size > 0) {
                const [oldestUserId, oldestBot] = this.bots.entries().next().value;
                if (oldestBot) {
                    oldestBot.stop();
                    this.bots.delete(oldestUserId);
                    this.io.to(oldestUserId).emit('bot-error', {
                        slotId: oldestUserId,
                        error: 'Bot stopped automatically by Cloud Watchdog to prevent memory overflow.',
                    });
                }
            }
        });
    }
    setupProcessExitHandlers() {
        let isExiting = false;
        const handleExit = async (signal) => {
            if (isExiting)
                return;
            isExiting = true;
            this.watchdog.stop();
            await this.stopAll(`CraftBot daemon stopped (${signal}).`);
            process.exit(0);
        };
        process.on('SIGINT', () => { void handleExit('SIGINT'); });
        process.on('SIGTERM', () => { void handleExit('SIGTERM'); });
        // Global unhandled crash guards to protect the Node process
        process.on('uncaughtException', (err) => {
            console.error('[UNCAUGHT EXCEPTION]:', err?.message || err);
            const isNetError = err?.code === 'ETIMEDOUT' || err?.code === 'ECONNRESET' ||
                err?.message?.includes('ETIMEDOUT') || err?.message?.includes('ECONNRESET');
            if (isNetError) {
                console.warn('[BotManager] Network connection timeout/reset caught and absorbed safely.');
                return;
            }
        });
        process.on('unhandledRejection', (reason) => {
            const msg = reason?.message || String(reason);
            const isNetError = msg.includes('ETIMEDOUT') || msg.includes('ECONNRESET') || msg.includes('ECONNREFUSED');
            if (isNetError) {
                console.warn(`[Network] Connection attempt timed out or refused (${msg}). Auto-reconnect active.`);
                return;
            }
            console.error('[UNHANDLED REJECTION]:', msg);
        });
    }
}
exports.BotManager = BotManager;
