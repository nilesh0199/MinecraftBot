"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.BotInstance = void 0;
const mineflayer_1 = __importDefault(require("mineflayer"));
const mineflayer_pathfinder_1 = require("mineflayer-pathfinder");
const mineflayer_auto_eat_1 = require("mineflayer-auto-eat");
const validator_1 = require("../security/validator");
const GroqChatService_1 = require("../ai/GroqChatService");
const DiscordNotifier_1 = require("../notifications/DiscordNotifier");
const versionUtils_1 = require("./versionUtils");
class BotInstance {
    bot = null;
    config;
    userId;
    io;
    status = 'offline';
    uptimeStart = 0;
    sessionStartedAt = 0;
    isSilentRamRefresh = false;
    errorMessage = null;
    // Timers & intervals
    antiAfkInterval = null;
    autoAttackInterval = null;
    autoEatWatcherInterval = null;
    isEatingFallback = false;
    disconnectTimer = null;
    disconnectTimerEnd = null;
    stateBroadcastInterval = null;
    inGameWatchdogInterval = null;
    lastKeepAlivePacketTime = 0;
    lastInGameCommandTime = 0;
    hasAnnouncedSpawn = false;
    spawnTime = 0;
    lastPlayerGreetingTime = 0;
    lastEmittedChatMessage = { text: '', time: 0 };
    inventoryListenerAttached = false;
    trackedDoors = new Map();
    doorCooldowns = new Map();
    // Smart Reconnect & Offline Handling
    isExplicitlyStopped = false;
    retryCount = 0;
    reconnectStartedAt = 0;
    maxReconnectDurationMs = 10 * 60 * 1000; // 10-minute max retry window when server is off
    retryTimer = null;
    nextRetryAt = 0;
    proactiveReconnectTimer = null;
    // Automation flags
    isAntiAfkActive = true;
    isAutoEatActive = true;
    isAutoAttackActive = false;
    isAiChatActive = true;
    isFollowing = false;
    targetPlayerToFollow = null;
    onOwnerChanged;
    onUsernameChanged;
    tempLeaveTimer = null;
    groqService = GroqChatService_1.GroqChatService.getInstance();
    discord = DiscordNotifier_1.DiscordNotifier.getInstance();
    afkDirectionIndex = 0;
    afkCenterPosition = null;
    constructor(userId, config, io) {
        this.userId = userId;
        this.config = config;
        this.io = io;
        this.isAntiAfkActive = config.antiAfk ?? true;
        this.isAutoEatActive = config.autoEat ?? true;
        this.isAutoAttackActive = config.autoAttack ?? false;
        this.isAiChatActive = config.isAiChatActive ?? true;
        // Start continuous 1-second state broadcasting for this slot
        this.startStateBroadcasting();
    }
    /**
     * Cleanly destroy previous bot instance
     */
    destroyBot() {
        this.inventoryListenerAttached = false;
        if (this.inGameWatchdogInterval) {
            clearInterval(this.inGameWatchdogInterval);
            this.inGameWatchdogInterval = null;
        }
        if (this.bot) {
            try {
                if (this.bot.pathfinder) {
                    try {
                        this.bot.pathfinder.stop();
                    }
                    catch (e) { }
                }
                this.bot.removeAllListeners();
                this.bot.on('error', () => { }); // Pre-absorb any error events fired during teardown
                try {
                    this.bot.quit();
                }
                catch (e) { }
            }
            catch (e) { }
            this.bot = null;
        }
    }
    async start(isManual = false) {
        this.destroyBot();
        // Universal host and port normalization (handles host:port, prefixes, trailing slashes)
        const { host: cleanedHost, port: cleanedPort } = validator_1.SecurityValidator.cleanServerAddressAndPort(this.config.serverIp, this.config.serverPort);
        this.config.serverIp = cleanedHost;
        this.config.serverPort = cleanedPort;
        // Security Validation 1: Hostname / IP (SSRF Protection)
        const allowLocal = process.env.ALLOW_LOCAL_SERVERS === 'true';
        const hostValidation = validator_1.SecurityValidator.validateServerHost(this.config.serverIp, allowLocal);
        if (!hostValidation.valid) {
            this.failFast(hostValidation.error || 'Invalid server host.');
            return;
        }
        // Security Validation 2: Port
        const portValidation = validator_1.SecurityValidator.validatePort(this.config.serverPort, allowLocal);
        if (!portValidation.valid) {
            this.failFast(portValidation.error || 'Invalid server port.');
            return;
        }
        // Security Validation 3: Username
        const userValidation = validator_1.SecurityValidator.validateUsername(this.config.username);
        if (!userValidation.valid) {
            this.failFast(userValidation.error || 'Invalid bot username.');
            return;
        }
        // Security Validation 4: Owner IGN
        const ownerValidation = validator_1.SecurityValidator.validateUsername(this.config.ownerIgn);
        if (!ownerValidation.valid) {
            this.failFast(ownerValidation.error || 'Invalid Owner Minecraft IGN.');
            return;
        }
        this.status = 'connecting';
        this.isExplicitlyStopped = false;
        if (isManual) {
            this.retryCount = 0;
            this.reconnectStartedAt = 0;
            this.sessionStartedAt = Date.now();
            this.isSilentRamRefresh = false;
        }
        else if (this.sessionStartedAt === 0) {
            this.sessionStartedAt = Date.now();
        }
        this.cancelRetryTimer();
        this.broadcastState();
        console.log(`[Bot ${this.config.username}] Connecting to ${hostValidation.sanitized}:${portValidation.sanitized}...`);
        this.emitChatMessage(`Connecting to ${this.config.serverIp}:${this.config.serverPort}...`, undefined, true);
        try {
            const requestedVersion = (this.config.version || '').trim();
            let resolvedVersion = false;
            if (requestedVersion && requestedVersion !== 'auto') {
                const versionCheck = (0, versionUtils_1.checkVersionSupport)(requestedVersion);
                if (!versionCheck.supported) {
                    this.failFast(versionCheck.reason || `Unsupported Minecraft version: ${requestedVersion}`);
                    return;
                }
                resolvedVersion = versionCheck.resolvedVersion || requestedVersion;
            }
            else {
                // True auto-detect: probe server protocol first so unsupported future versions fail cleanly
                const probe = await (0, versionUtils_1.probeServerVersion)(hostValidation.sanitized, portValidation.sanitized, 5000);
                if (probe.ok && probe.supported === false) {
                    this.failFast(probe.reason || `Server version "${probe.versionName}" is not supported.`);
                    return;
                }
                if (probe.ok && probe.supported && probe.matchedVersion) {
                    resolvedVersion = probe.matchedVersion;
                    console.log(`[Bot ${this.config.username}] Auto-detected server version: ${probe.versionName} (protocol ${probe.protocol}) -> using ${resolvedVersion}`);
                    this.emitChatMessage(`Auto-detected Minecraft ${resolvedVersion} (protocol ${probe.protocol}).`, undefined, true);
                }
                else {
                    // Ping failed or server is still booting — let mineflayer negotiate natively
                    resolvedVersion = false;
                }
            }
            if (this.isExplicitlyStopped)
                return;
            const botOpts = {
                host: hostValidation.sanitized,
                port: portValidation.sanitized,
                username: userValidation.sanitized,
                auth: 'offline', // Cracked server authentication
                version: resolvedVersion,
                checkTimeoutInterval: 75000, // Phase 1: 75s protects initial chunk generation and world spawn from timing out
                hideErrors: false,
            };
            this.bot = mineflayer_1.default.createBot(botOpts);
            this.setupListeners();
            this.bot.loadPlugin(mineflayer_pathfinder_1.pathfinder);
            this.bot.loadPlugin(mineflayer_auto_eat_1.plugin);
        }
        catch (err) {
            const classified = (0, versionUtils_1.classifyConnectionError)(err, this.config.version);
            this.failFast(classified.message || 'Failed to initialize Minecraft client.');
        }
    }
    formatUptime(startMs = this.uptimeStart) {
        if (!startMs || startMs <= 0)
            return '0s';
        const totalSec = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
        const h = Math.floor(totalSec / 3600);
        const m = Math.floor((totalSec % 3600) / 60);
        const s = totalSec % 60;
        if (h > 0)
            return `${h}h ${m}m ${s}s`;
        if (m > 0)
            return `${m}m ${s}s`;
        return `${s}s`;
    }
    getBotSnapshotFields() {
        const pos = this.bot?.entity?.position;
        const coordStr = pos ? `${Math.round(pos.x)}, ${Math.round(pos.y)}, ${Math.round(pos.z)}` : 'Unknown';
        const dim = String(this.bot?.game?.dimension || 'overworld').replace('minecraft:', '');
        const hp = typeof this.bot?.health === 'number' ? Math.round(this.bot.health * 10) / 10 : null;
        const food = typeof this.bot?.food === 'number' ? Math.round(this.bot.food) : null;
        return {
            coordStr,
            dim,
            hp,
            food,
            version: String(this.bot?.version || this.config.version || 'auto'),
            ping: `${this.bot?.player?.ping ?? 0}ms`,
        };
    }
    failFast(error) {
        const wasRamRefresh = this.isSilentRamRefresh;
        this.isSilentRamRefresh = false;
        this.status = 'error';
        this.errorMessage = error;
        const totalUptime = this.sessionStartedAt > 0 ? this.formatUptime(this.sessionStartedAt) : '0s';
        this.sessionStartedAt = 0;
        this.broadcastState();
        this.io.to(this.userId).emit('bot-error', { slotId: this.userId, error });
        this.discord.notify({
            kind: 'fatal_error',
            slotId: this.userId,
            botUsername: this.config.username,
            serverLabel: `${this.config.serverIp}:${this.config.serverPort}`,
            ownerIgn: this.config.ownerIgn,
            title: wasRamRefresh ? '3h RAM Refresh Failed' : 'Connection Failed (Fatal Error)',
            description: wasRamRefresh ? `Scheduled 3h RAM cleanup reconnect was interrupted: ${error}` : error,
            fields: [
                { name: 'Version', value: String(this.config.version || 'auto'), inline: true },
                { name: 'Total Uptime', value: totalUptime, inline: true },
            ],
            urgent: true,
        });
    }
    setupListeners() {
        if (!this.bot)
            return;
        // 1.21+ Player Knockback & Velocity Fix
        const client = this.bot?._client;
        if (client && client.on) {
            // Track keepalive packets sent by Aternos for the in-game watchdog
            client.on('keep_alive', () => {
                this.lastKeepAlivePacketTime = Date.now();
            });
            client.on('entity_velocity', (packet) => {
                if (!this.bot?.entity || packet.entityId !== this.bot.entity.id)
                    return;
                if (packet.velocity && typeof packet.velocity.x === 'number') {
                    if ((0, versionUtils_1.isModernVersion)(this.bot.version)) {
                        this.bot.entity.velocity.set(packet.velocity.x, packet.velocity.y, packet.velocity.z);
                    }
                }
            });
        }
        // 1. Modern Server Resource Pack Handler (Prevents login limbo kicks)
        this.bot.on('resourcePack', (_url, _hash) => {
            try {
                console.log(`[Bot ${this.config.username}] Server requested resource pack. Accepting...`);
                if (this.bot?.acceptResourcePack) {
                    this.bot.acceptResourcePack();
                }
            }
            catch (e) { }
        });
        // 2. Respawn / Dimension Change Handler (Prevents entity & pathfinding desyncs)
        this.bot.on('respawn', () => {
            try {
                console.log(`[Bot ${this.config.username}] Bot respawned / dimension transitioned.`);
                this.stopFollow();
                this.broadcastState();
            }
            catch (e) { }
        });
        // 2b. Bed Sleep & Wake Events
        this.bot.on('sleep', () => {
            console.log(`[Bot ${this.config.username}] Bot entered bed to sleep.`);
            this.broadcastState();
        });
        this.bot.on('wake', () => {
            console.log(`[Bot ${this.config.username}] Bot woke up from bed.`);
            try {
                this.bot?.chat('☀️ Good morning! Woke up from bed.');
            }
            catch (e) { }
            this.broadcastState();
        });
        // 2c. Successful Login Handshake with Server
        this.bot.on('login', () => {
            console.log(`[Bot ${this.config.username}] Successfully logged into ${this.config.serverIp}:${this.config.serverPort}! Waiting for world chunks...`);
            this.emitChatMessage(`✅ Logged into server successfully! Loading world chunks...`, undefined, true);
            this.status = 'connecting';
            this.errorMessage = 'Logged in! Loading world chunks...';
            this.broadcastState();
        });
        // 3. Successful Spawn in World
        this.bot.once('spawn', () => {
            try {
                console.log(`[Bot ${this.config.username}] Successfully spawned in ${this.config.serverIp}!`);
                this.emitChatMessage(`🌍 Spawned into world! Bot is online and active.`, undefined, true);
                this.status = 'online';
                this.uptimeStart = Date.now();
                this.spawnTime = Date.now();
                this.errorMessage = null;
                this.retryCount = 0;
                this.reconnectStartedAt = 0;
                this.cancelRetryTimer();
                // Phase 2: Start in-game keep-alive watchdog (catches silent proxy disconnects in 22s to beat Aternos 60s shutdown)
                this.startInGameWatchdog();
                // Schedule proactive memory-cleanup reconnect (default: every 3 hours, configurable via PROACTIVE_RECONNECT_HOURS)
                this.scheduleProactiveReconnect();
                // Notify Discord Webhook when spawned (stay silent on a normal scheduled 3h RAM refresh)
                this.discord.resetCooldown(`${this.userId}:low_hp`);
                this.discord.resetCooldown(`${this.userId}:low_food`);
                if (this.isSilentRamRefresh) {
                    this.isSilentRamRefresh = false;
                    console.log(`[Bot ${this.config.username}] Silent 3h RAM-cleanup refresh complete — back online!`);
                }
                else {
                    const snap = this.getBotSnapshotFields();
                    this.discord.notify({
                        kind: 'online',
                        slotId: this.userId,
                        botUsername: this.config.username,
                        serverLabel: `${this.config.serverIp}:${this.config.serverPort}`,
                        ownerIgn: this.config.ownerIgn,
                        title: 'Bot Online',
                        description: `Spawned and ready on **${this.config.serverIp}:${this.config.serverPort}**.`,
                        fields: [
                            { name: 'Health', value: `❤️ ${snap.hp ?? 20}/20`, inline: true },
                            { name: 'Hunger', value: `🍗 ${snap.food ?? 20}/20`, inline: true },
                            { name: 'Ping', value: snap.ping, inline: true },
                            { name: 'Coords', value: snap.coordStr, inline: true },
                            { name: 'Dimension', value: snap.dim, inline: true },
                            { name: 'Version', value: snap.version, inline: true },
                        ],
                    });
                }
                // Setup pathfinder movements with anti-cheat safe defaults & door navigation
                if (this.bot) {
                    const defaultMove = new mineflayer_pathfinder_1.Movements(this.bot);
                    defaultMove.canDig = false; // Prevents triggering server anti-cheat for impossible mining
                    defaultMove.allow1by1towers = false;
                    defaultMove.allowFreeMotion = false;
                    defaultMove.canOpenDoors = true; // Enables opening doors & fence gates smoothly during pathfinding
                    // Register all non-iron doors, trapdoors, and fence gates as openable
                    if (this.bot.registry?.blocksArray) {
                        this.bot.registry.blocksArray.forEach((b) => {
                            if (b && b.name) {
                                const name = b.name.toLowerCase();
                                const isPassableDoor = (name.endsWith('_door') || name.endsWith('_gate') || name.endsWith('_fence_gate')) && !name.includes('iron');
                                if (isPassableDoor) {
                                    defaultMove.openable.add(b.id);
                                }
                            }
                        });
                    }
                    // Patch getBlock on defaultMove so pathfinder A* considers wooden doors openable, safe, and traversable
                    const originalGetBlock = defaultMove.getBlock.bind(defaultMove);
                    defaultMove.getBlock = (node, dx, dy, dz) => {
                        const b = originalGetBlock(node, dx, dy, dz);
                        if (b && b.name) {
                            const name = b.name.toLowerCase();
                            const isPassableDoor = (name.endsWith('_door') || name.endsWith('_gate') || name.endsWith('_fence_gate')) && !name.includes('iron');
                            if (isPassableDoor) {
                                b.openable = true;
                                b.safe = true;
                                b.physical = false; // Pathfinder calculates path straight through the doorway without treating it as solid rock!
                            }
                        }
                        return b;
                    };
                    // Patch safeOrBreak on defaultMove so doors have minimal traversal cost and never require breaking
                    const originalSafeOrBreak = defaultMove.safeOrBreak.bind(defaultMove);
                    defaultMove.safeOrBreak = (block, ...args) => {
                        if (block && block.name) {
                            const name = block.name.toLowerCase();
                            const isPassableDoor = (name.endsWith('_door') || name.endsWith('_gate') || name.endsWith('_fence_gate')) && !name.includes('iron');
                            if (isPassableDoor) {
                                return 1; // Minimal step cost, no mining
                            }
                        }
                        return originalSafeOrBreak(block, ...args);
                    };
                    this.bot.pathfinder.setMovements(defaultMove);
                    this.bot.pathfinder.thinkTimeout = 8000;
                }
                // Spawn announcement & greeting
                if (!this.hasAnnouncedSpawn) {
                    this.hasAnnouncedSpawn = true;
                    setTimeout(() => {
                        try {
                            if (this.bot && this.status === 'online') {
                                this.bot.chat('CraftBot 24/7 online! Type "!help" or mention me for commands.');
                            }
                        }
                        catch (e) { }
                    }, 2500);
                }
                // Handle optional AuthMe auto-login
                if (this.config.authPassword && this.bot) {
                    setTimeout(() => {
                        try {
                            if (this.bot && this.status === 'online') {
                                console.log(`[Bot ${this.config.username}] Sending auto-login command...`);
                                this.bot.chat(`/login ${this.config.authPassword}`);
                            }
                        }
                        catch (e) {
                            console.error('Auto-login error:', e);
                        }
                    }, 1200);
                }
                // Configure auto-eat plugin with optimal options & listeners
                if (this.bot?.autoEat) {
                    this.bot.autoEat.options = {
                        priority: 'foodPoints',
                        startAt: 16,
                        eatingTimeout: 3000,
                        bannedFood: ['rotten_flesh', 'spider_eye', 'poisonous_potato', 'pufferfish', 'chorus_fruit', 'suspicious_stew'],
                        ignoreInventoryCheck: true,
                        checkOnItemPickup: true,
                        offhand: true,
                        equipOldItem: true,
                    };
                    if (this.isAutoEatActive) {
                        this.bot.autoEat.enable();
                    }
                    else {
                        this.bot.autoEat.disable();
                    }
                    this.bot.on('autoeat_started', (item, offhand) => {
                        console.log(`[Bot ${this.config.username}] Auto-eating ${item?.name || 'food'} (${offhand ? 'offhand' : 'main hand'})...`);
                        this.emitChatMessage(`🍖 Auto-eating ${item?.name || 'food'}...`, undefined, true);
                    });
                    this.bot.on('autoeat_finished', (item) => {
                        console.log(`[Bot ${this.config.username}] Finished eating ${item?.name || 'food'}. Food: ${this.bot?.food}/20`);
                        this.emitChatMessage(`✅ Finished eating ${item?.name || 'food'}. Hunger: ${this.bot?.food}/20`, undefined, true);
                        this.broadcastState();
                    });
                    this.bot.on('autoeat_error', (err) => {
                        // If plugin failed, try our direct fallback eater
                        if (this.isAutoEatActive && this.bot && this.bot.food <= 16) {
                            this.manualEatFood();
                        }
                    });
                }
                // Start automation and state broadcasting loops
                this.startAntiAfk();
                this.startAutoAttack();
                this.startAutoEatWatcher();
                this.startStateBroadcasting();
                // Broadcast initial states & hook inventory updates (avoid duplicate listener)
                if (!this.inventoryListenerAttached && this.bot && this.bot.inventory?.on) {
                    this.inventoryListenerAttached = true;
                    this.bot.inventory.on('updateSlot', () => {
                        this.broadcastInventory();
                    });
                }
                this.broadcastState();
                this.broadcastInventory();
            }
            catch (err) {
                console.error(`[Bot ${this.config.username} Spawn Setup Error]:`, err);
            }
        });
        // In-Game Chat Command Listener (commands processed without emitting duplicate UI chat)
        this.bot.on('chat', (username, message) => {
            try {
                const sanitizedText = validator_1.SecurityValidator.sanitizeChatMessage(message);
                const textToDisplay = sanitizedText.sanitized || message;
                // Process in-game commands (public and owner-only)
                this.handleInGameCommand(username, textToDisplay);
            }
            catch (err) {
                console.error('Chat handling error:', err);
            }
        });
        // Unified In-Game Chat & System Messages Listener with Deduplication
        this.bot.on('message', (jsonMsg) => {
            try {
                const plainText = jsonMsg.toString();
                if (!plainText.trim())
                    return;
                const sanitized = validator_1.SecurityValidator.sanitizeChatMessage(plainText);
                const textToDisplay = sanitized.sanitized || plainText;
                // Emit single unified message to web dashboard
                this.emitChatMessage(textToDisplay, undefined, true, jsonMsg);
                // Check for authentic whisper commands
                this.handleWhisperFromText(textToDisplay);
            }
            catch (err) {
                console.error('System message handling error:', err);
            }
        });
        // Welcome Greeting for New Players Joining (with 10-minute anti-spam cooldown)
        this.bot.on('playerJoined', (player) => {
            try {
                if (!player || !player.username)
                    return;
                // Never greet self or bot username
                const ign = String(player.username).trim();
                if (!ign || ign.toLowerCase() === this.config.username.toLowerCase())
                    return;
                if (this.bot?.username && ign.toLowerCase() === this.bot.username.toLowerCase())
                    return;
                // Skip during initial 8 seconds of spawn to prevent greeting all players already on the server
                if (Date.now() - this.spawnTime < 8000)
                    return;
                // Anti-spam cooldown: at most 1 greeting every 10 minutes if players join quickly
                const now = Date.now();
                const tenMinutesMs = 10 * 60 * 1000;
                if (now - this.lastPlayerGreetingTime < tenMinutesMs) {
                    return;
                }
                this.lastPlayerGreetingTime = now;
                const welcomeMsg = `Hello ${ign}! Type !help for commands`;
                console.log(`[Bot ${this.config.username}] Welcomed joining player ${ign}: "${welcomeMsg}"`);
                if (this.status === 'online' && this.bot) {
                    this.bot.chat(welcomeMsg);
                }
                this.emitChatMessage(`👋 ${welcomeMsg}`, this.config.username, false);
            }
            catch (err) {
                console.warn(`[Bot ${this.config.username}] Error in playerJoined greeting:`, err);
            }
        });
        // Smart Door Handler: Dormant when idle; checks doors only when actively following a player
        let doorTickCounter = 0;
        this.bot.on('physicTick', () => {
            if (!this.isFollowing)
                return;
            doorTickCounter++;
            if (doorTickCounter % 6 === 0) {
                this.handleSmartDoors();
            }
        });
        // Health & Hunger updates
        this.bot.on('health', () => {
            this.broadcastState();
            if (this.status !== 'online' || !this.bot)
                return;
            const hp = typeof this.bot.health === 'number' ? this.bot.health : 20;
            const food = typeof this.bot.food === 'number' ? this.bot.food : 20;
            const pos = this.bot.entity?.position;
            const coordStr = pos ? `${Math.round(pos.x)}, ${Math.round(pos.y)}, ${Math.round(pos.z)}` : 'Unknown';
            if (hp >= 12) {
                this.discord.resetCooldown(`${this.userId}:low_hp`);
            }
            else if (hp > 0 && hp <= 6) {
                this.discord.notify({
                    kind: 'low_hp',
                    slotId: this.userId,
                    botUsername: this.config.username,
                    serverLabel: `${this.config.serverIp}:${this.config.serverPort}`,
                    ownerIgn: this.config.ownerIgn,
                    title: `Low Health (${Math.round(hp * 10) / 10}/20)`,
                    description: `Bot took damage — check on it before it dies.`,
                    fields: [
                        { name: 'Health', value: `❤️ ${Math.round(hp * 10) / 10}/20`, inline: true },
                        { name: 'Hunger', value: `🍗 ${Math.round(food)}/20`, inline: true },
                        { name: 'Uptime', value: this.formatUptime(), inline: true },
                        { name: 'Coords', value: coordStr, inline: true },
                        { name: 'Dimension', value: String(this.bot.game?.dimension || 'overworld').replace('minecraft:', ''), inline: true },
                    ],
                    urgent: true,
                    cooldownKey: `${this.userId}:low_hp`,
                    cooldownMs: 2 * 60 * 1000,
                });
            }
            if (food >= 14) {
                this.discord.resetCooldown(`${this.userId}:low_food`);
            }
            else if (food <= 6) {
                this.discord.notify({
                    kind: 'low_food',
                    slotId: this.userId,
                    botUsername: this.config.username,
                    serverLabel: `${this.config.serverIp}:${this.config.serverPort}`,
                    ownerIgn: this.config.ownerIgn,
                    title: `Low Hunger (${Math.round(food)}/20)`,
                    description: `Food is running low — check bot inventory for food.`,
                    fields: [
                        { name: 'Health', value: `❤️ ${Math.round(hp * 10) / 10}/20`, inline: true },
                        { name: 'Hunger', value: `🍗 ${Math.round(food)}/20`, inline: true },
                        { name: 'Coords', value: coordStr, inline: true },
                    ],
                    cooldownKey: `${this.userId}:low_food`,
                    cooldownMs: 5 * 60 * 1000,
                });
            }
        });
        // Death Alert
        this.bot.on('death', () => {
            const pos = this.bot?.entity?.position;
            const coordStr = pos ? `${Math.round(pos.x)}, ${Math.round(pos.y)}, ${Math.round(pos.z)}` : 'Unknown';
            const dim = String(this.bot?.game?.dimension || 'overworld').replace('minecraft:', '');
            console.warn(`[Bot ${this.config.username}] Bot died at ${coordStr} (${dim}).`);
            this.emitChatMessage(`💀 Bot died at ${coordStr} (${dim}).`, undefined, true);
            this.discord.notify({
                kind: 'death',
                slotId: this.userId,
                botUsername: this.config.username,
                serverLabel: `${this.config.serverIp}:${this.config.serverPort}`,
                ownerIgn: this.config.ownerIgn,
                title: 'Bot Died',
                description: `Last known position before respawn:`,
                fields: [
                    { name: 'Coords', value: coordStr, inline: true },
                    { name: 'Dimension', value: dim, inline: true },
                    { name: 'Uptime', value: this.formatUptime(), inline: true },
                ],
                urgent: true,
            });
        });
        // Inventory Updates
        this.bot.on('playerCollect', () => {
            this.broadcastInventory();
        });
        // Inventory Updates (safely hook when inventory is ready or when windows open)
        if (!this.inventoryListenerAttached && this.bot?.inventory?.on) {
            this.inventoryListenerAttached = true;
            this.bot.inventory.on('updateSlot', () => {
                this.broadcastInventory();
            });
        }
        this.bot.on('windowOpen', (window) => {
            try {
                if (window?.on) {
                    window.on('updateSlot', () => {
                        this.broadcastInventory();
                    });
                }
            }
            catch (e) { }
        });
        // Error & Disconnection Handling
        this.bot.on('kicked', (reason) => {
            let reasonStr = '';
            if (typeof reason === 'string') {
                reasonStr = reason;
            }
            else if (reason && typeof reason === 'object') {
                if (reason.extra && Array.isArray(reason.extra)) {
                    reasonStr = reason.extra.map((e) => (typeof e === 'object' ? (e.text || '') : String(e))).join('').trim();
                }
                if (!reasonStr && reason.text) {
                    reasonStr = reason.text;
                }
                if (!reasonStr && reason.translate) {
                    reasonStr = reason.translate;
                }
                if (!reasonStr) {
                    reasonStr = JSON.stringify(reason);
                }
            }
            if (!reasonStr || reasonStr === '{"text":""}' || reasonStr === '{}') {
                reasonStr = 'Server is offline or starting up (Aternos server rejected connection)';
            }
            console.log(`[Bot ${this.config.username}] Kicked from server: ${reasonStr}`);
            // Auto-detect version mismatch from kick message (supports 1.x and 26.x+ versioning)
            const detectedVersion = (0, versionUtils_1.extractVersionFromMessage)(reasonStr);
            if (detectedVersion) {
                const versionCheck = (0, versionUtils_1.checkVersionSupport)(detectedVersion);
                if (!versionCheck.supported) {
                    const totalUptime = this.sessionStartedAt > 0 ? this.formatUptime(this.sessionStartedAt) : '0s';
                    this.isSilentRamRefresh = false;
                    this.sessionStartedAt = 0;
                    console.warn(`[Bot ${this.config.username}] Server requires unsupported version ${detectedVersion}. Disabling auto-reconnect.`);
                    this.status = 'error';
                    this.uptimeStart = 0;
                    this.errorMessage = versionCheck.reason || `Unsupported Minecraft version: ${detectedVersion}`;
                    this.isExplicitlyStopped = true;
                    this.cancelRetryTimer();
                    this.broadcastState();
                    this.io.to(this.userId).emit('bot-error', { slotId: this.userId, error: this.errorMessage });
                    this.discord.notify({
                        kind: 'fatal_error',
                        slotId: this.userId,
                        botUsername: this.config.username,
                        serverLabel: `${this.config.serverIp}:${this.config.serverPort}`,
                        ownerIgn: this.config.ownerIgn,
                        title: 'Unsupported Server Version',
                        description: this.errorMessage,
                        fields: [
                            { name: 'Required Version', value: detectedVersion, inline: true },
                            { name: 'Total Uptime', value: totalUptime, inline: true },
                        ],
                        urgent: true,
                    });
                    this.destroyBot();
                    this.cleanup();
                    return;
                }
                console.log(`[Bot ${this.config.username}] Detected server version from kick: ${detectedVersion}. Auto-adapting version.`);
                this.emitChatMessage(`ℹ️ Detected server version ${detectedVersion}. Auto-adapting for reconnect...`, undefined, true);
                this.config.version = versionCheck.resolvedVersion || detectedVersion;
            }
            else if (this.config.version &&
                this.config.version !== 'auto' &&
                (reasonStr.toLowerCase().includes('outdated') ||
                    reasonStr.toLowerCase().includes('protocol'))) {
                console.log(`[Bot ${this.config.username}] Handshake rejected with version ${this.config.version}. Switching to auto-negotiate for retry.`);
                this.emitChatMessage(`⚠️ Server rejected version ${this.config.version}. Auto-detecting exact server version on retry...`, undefined, true);
                this.config.version = 'auto';
            }
            // Check if kick is permanent ban or whitelist rejection
            const isPermanent = validator_1.SecurityValidator.isBanOrPermanentKick(reasonStr);
            if (isPermanent) {
                const totalUptime = this.sessionStartedAt > 0 ? this.formatUptime(this.sessionStartedAt) : '0s';
                this.isSilentRamRefresh = false;
                this.sessionStartedAt = 0;
                console.warn(`[Bot ${this.config.username}] Server issued ban/whitelist kick. Auto-reconnect permanently disabled.`);
                this.status = 'error';
                this.uptimeStart = 0;
                this.errorMessage = `Banned or not whitelisted: ${reasonStr}`;
                this.isExplicitlyStopped = true;
                this.cancelRetryTimer();
                this.broadcastState();
                this.io.to(this.userId).emit('bot-error', { slotId: this.userId, error: `Kicked: ${reasonStr}` });
                this.discord.notify({
                    kind: 'fatal_error',
                    slotId: this.userId,
                    botUsername: this.config.username,
                    serverLabel: `${this.config.serverIp}:${this.config.serverPort}`,
                    ownerIgn: this.config.ownerIgn,
                    title: 'Permanent Kick / Ban / Whitelist',
                    description: reasonStr,
                    fields: [{ name: 'Total Uptime', value: totalUptime, inline: true }],
                    urgent: true,
                });
                this.destroyBot();
                this.cleanup();
                return;
            }
            this.uptimeStart = 0;
            this.handleAutoReconnect(`Kicked: ${reasonStr}`);
        });
        this.bot.on('end', (reason) => {
            console.log(`[Bot ${this.config.username}] Connection ended:`, reason);
            this.uptimeStart = 0;
            this.handleAutoReconnect(`Disconnected from server (${reason || 'server closed'})`);
        });
        this.bot.on('error', (err) => {
            console.error(`[Bot ${this.config.username}] Error:`, err);
            this.uptimeStart = 0;
            const classified = (0, versionUtils_1.classifyConnectionError)(err, this.config.version);
            if (classified.fatal) {
                this.status = 'error';
                this.errorMessage = classified.message;
                this.isExplicitlyStopped = true;
                this.cancelRetryTimer();
                this.broadcastState();
                this.io.to(this.userId).emit('bot-error', { slotId: this.userId, error: classified.message });
                this.discord.notify({
                    kind: 'fatal_error',
                    slotId: this.userId,
                    botUsername: this.config.username,
                    serverLabel: `${this.config.serverIp}:${this.config.serverPort}`,
                    ownerIgn: this.config.ownerIgn,
                    title: 'Connection Failed (Fatal Error)',
                    description: classified.message,
                    fields: [{ name: 'Version', value: String(this.config.version || 'auto'), inline: true }],
                    urgent: true,
                });
                this.destroyBot();
                this.cleanup();
                return;
            }
            this.handleAutoReconnect(classified.message);
        });
    }
    hasConnectedClients() {
        const rooms = this.io?.sockets?.adapter?.rooms;
        if (!rooms || typeof rooms.get !== 'function')
            return true;
        const room = rooms.get(this.userId);
        return Boolean(room && room.size > 0);
    }
    /**
     * Broadcast message to dashboard with deduplication protection
     */
    emitChatMessage(text, sender, isSystem = false, raw) {
        const now = Date.now();
        // Discard identical consecutive message if within 800ms
        if (this.lastEmittedChatMessage.text === text && now - this.lastEmittedChatMessage.time < 800) {
            return;
        }
        this.lastEmittedChatMessage = { text, time: now };
        // Skip payload allocation & socket emit when no UI browser is open (saves battery/CPU in background)
        if (!this.hasConnectedClients())
            return;
        this.io.to(this.userId).emit('chat-message', {
            slotId: this.userId,
            id: Math.random().toString(36).substring(2, 9),
            sender,
            text,
            raw,
            timestamp: now,
            isSystem,
        });
    }
    /**
     * Smart Door Navigator:
     * 1. Detects and opens closed wooden doors/gates in front of the bot during pathfinding and following
     * 2. Safely closes the door behind the bot once it has passed through
     */
    handleSmartDoors() {
        if (!this.bot || this.status !== 'online' || !this.bot.entity)
            return;
        if (this.bot.isSleeping)
            return;
        // SmartDoor should only operate when actively following or pathfinding
        const isActivelyNavigating = this.isFollowing || Boolean(this.bot.pathfinder?.isMoving?.());
        if (!isActivelyNavigating) {
            if (this.trackedDoors.size > 0) {
                this.trackedDoors.clear();
            }
            return;
        }
        const pos = this.bot.entity.position;
        const now = Date.now();
        const isPassableDoor = (name) => {
            if (!name)
                return false;
            const lower = name.toLowerCase();
            if (lower.includes('iron'))
                return false; // Iron doors/gates require redstone
            return lower.endsWith('_door') || lower.endsWith('_fence_gate') || lower.endsWith('_gate') || lower.endsWith('_trapdoor');
        };
        // 1. SCAN FOR NEARBY DOORS (Radius 2.5 blocks)
        for (let dx = -2; dx <= 2; dx++) {
            for (let dy = -1; dy <= 2; dy++) {
                for (let dz = -2; dz <= 2; dz++) {
                    try {
                        const blockPos = pos.offset(dx, dy, dz);
                        const block = this.bot.blockAt(blockPos);
                        if (!block || !isPassableDoor(block.name))
                            continue;
                        const props = block.getProperties ? block.getProperties() : null;
                        const isOpen = props?.open === true || props?.open === 'true';
                        // Canonicalize to lower block for 2-block tall doors
                        const isUpper = props?.half === 'upper';
                        const canonicalBlock = isUpper ? (this.bot.blockAt(block.position.offset(0, -1, 0)) || block) : block;
                        const cPos = canonicalBlock.position;
                        const key = `${cPos.x},${cPos.y},${cPos.z}`;
                        const dist = pos.distanceTo(cPos);
                        const cooldown = this.doorCooldowns.get(key) || 0;
                        // Scenario A: CLOSED DOOR NEARBY -> Open it so bot can pass
                        if (!isOpen) {
                            // Open when bot is within interaction range (<= 2.6 blocks) and not on recent cooldown
                            if (dist <= 2.6 && now - cooldown > 900) {
                                this.doorCooldowns.set(key, now);
                                this.bot.activateBlock(canonicalBlock).then(() => {
                                    console.log(`[SmartDoor] Opened door at (${cPos.x}, ${cPos.y}, ${cPos.z})`);
                                }).catch(() => { });
                                // Track this door so we close it after walking through
                                this.trackedDoors.set(key, {
                                    x: cPos.x,
                                    y: cPos.y,
                                    z: cPos.z,
                                    openedAt: now,
                                    initialDist: dist,
                                    minDist: dist,
                                });
                            }
                        }
                        // Scenario B: OPEN DOOR NEARBY -> Register to track and close after passing
                        else if (isOpen && !this.trackedDoors.has(key) && dist <= 2.2) {
                            this.trackedDoors.set(key, {
                                x: cPos.x,
                                y: cPos.y,
                                z: cPos.z,
                                openedAt: now,
                                initialDist: dist,
                                minDist: dist,
                            });
                        }
                    }
                    catch (e) { }
                }
            }
        }
        // 2. CHECK TRACKED DOORS TO CLOSE BEHIND THE BOT
        for (const [key, tracked] of this.trackedDoors.entries()) {
            try {
                const doorPos = pos.offset(0, 0, 0);
                doorPos.x = tracked.x;
                doorPos.y = tracked.y;
                doorPos.z = tracked.z;
                const doorBlock = this.bot.blockAt(doorPos);
                if (!doorBlock || !isPassableDoor(doorBlock.name)) {
                    this.trackedDoors.delete(key);
                    continue;
                }
                const currentDist = pos.distanceTo(doorPos);
                tracked.minDist = Math.min(tracked.minDist, currentDist);
                // Conditions to close door:
                // 1. Bot has passed through (minDist was close <= 1.4, now currentDist >= 1.8)
                // 2. Bot is safely outside the door swing/collision box (1.8 <= currentDist <= 3.2)
                // 3. Not on recent action cooldown
                const cooldown = this.doorCooldowns.get(key) || 0;
                const hasPassed = (tracked.minDist <= 1.4 && currentDist >= 1.8 && currentDist <= 3.2) ||
                    (currentDist > tracked.initialDist + 0.8 && currentDist >= 1.8 && currentDist <= 3.2);
                if (hasPassed && now - cooldown > 900) {
                    const props = doorBlock.getProperties ? doorBlock.getProperties() : null;
                    const isOpen = props?.open === true || props?.open === 'true';
                    if (isOpen) {
                        this.doorCooldowns.set(key, now);
                        this.bot.activateBlock(doorBlock).then(() => {
                            console.log(`[SmartDoor] Closed door behind bot at (${tracked.x}, ${tracked.y}, ${tracked.z})`);
                        }).catch(() => { });
                    }
                    this.trackedDoors.delete(key);
                }
                else if (currentDist > 3.6 || now - tracked.openedAt > 10000) {
                    // Beyond reach or timed out, stop tracking
                    this.trackedDoors.delete(key);
                }
            }
            catch (e) {
                this.trackedDoors.delete(key);
            }
        }
    }
    /**
     * Process in-game commands sent in public chat
     * Tiered System: Common commands for everyone, Owner-only commands strictly for ownerIgn
     */
    handleInGameCommand(sender, message) {
        if (!this.bot || this.status !== 'online')
            return;
        // Do not respond to self
        if (sender.trim().toLowerCase() === this.config.username.trim().toLowerCase())
            return;
        const trimmed = message.trim();
        const lower = trimmed.toLowerCase();
        const isOwner = sender.trim().toLowerCase() === this.config.ownerIgn.trim().toLowerCase();
        const botNameLower = this.config.username.trim().toLowerCase();
        const isMention = lower.includes(botNameLower) || lower.includes('@' + botNameLower);
        if (isMention && !trimmed.startsWith('!') && this.discord.isMentionRelayEnabled()) {
            this.discord.notify({
                kind: 'mention',
                slotId: this.userId,
                botUsername: this.config.username,
                serverLabel: `${this.config.serverIp}:${this.config.serverPort}`,
                ownerIgn: this.config.ownerIgn,
                title: `Mention from ${sender}`,
                description: trimmed,
                fields: [{ name: 'Player', value: `\`${sender}\``, inline: true }],
                cooldownKey: `${this.userId}:mention`,
                cooldownMs: 10000,
            });
        }
        // Throttle commands to prevent chat spam (min 1 second between replies)
        const now = Date.now();
        if (now - this.lastInGameCommandTime < 1000)
            return;
        // 1. HELP / COMMANDS (Available for everyone)
        if (lower === '!help' || lower === '!commands' || lower === '!cmds') {
            this.lastInGameCommandTime = now;
            this.bot.chat(`[Commands] Public: !help, !joke, !chat <msg>, !sleep, !wake, !nightskip, !follow, !stop, !status | Owner (${this.config.ownerIgn}): !shutdown bot, !transfer <IGN>, !ai on/off, !dropall, !eat, !attack`);
            return;
        }
        // 1b. JOKE / HUMOR (Available for everyone)
        if (lower === '!joke' || lower === '!funny' || lower === '!telljoke') {
            this.lastInGameCommandTime = now;
            this.tellJoke();
            return;
        }
        // 2. SLEEP IN BED (Available for everyone)
        if (lower === '!sleep' || lower === '!bed' || lower === '!gotosleep') {
            this.lastInGameCommandTime = now;
            this.goToSleep();
            return;
        }
        // 3. WAKE UP FROM BED (Available for everyone)
        if (lower === '!wake' || lower === '!wakeup') {
            this.lastInGameCommandTime = now;
            this.wakeUp();
            return;
        }
        // 4. NIGHT SKIP (Leave for 1 minute so players can sleep, then auto-rejoin)
        if (lower === '!nightskip' || lower === '!sleepleave' || lower === '!nap') {
            this.lastInGameCommandTime = now;
            this.temporarySleepLeave(60);
            return;
        }
        // 5. MISUNDERSTOOD LEAVE / QUIT (Safety prompt to prevent accidental bot termination)
        if (lower === '!leave' || lower === '!quit' || lower === '!disconnect') {
            this.lastInGameCommandTime = now;
            this.bot.chat(`[Notice] To let players sleep, use "!nightskip" (leaves for 1 min & auto-rejoins). To permanently shut me down, owner <${this.config.ownerIgn}> can type "!shutdown bot".`);
            return;
        }
        // 6. AI COMPANION TOGGLE (Owner only)
        if (lower === '!ai on' || lower === '!ai enable') {
            this.lastInGameCommandTime = now;
            if (!isOwner) {
                this.bot.chat(`Sorry ${sender}, only owner <${this.config.ownerIgn}> can toggle AI mode!`);
                return;
            }
            this.isAiChatActive = true;
            this.broadcastState();
            this.bot.chat(`[AI] Groq AI Chat Companion enabled! Talk to me with @${this.config.username} or "!chat <message>".`);
            return;
        }
        if (lower === '!ai off' || lower === '!ai disable') {
            this.lastInGameCommandTime = now;
            if (!isOwner) {
                this.bot.chat(`Sorry ${sender}, only owner <${this.config.ownerIgn}> can toggle AI mode!`);
                return;
            }
            this.isAiChatActive = false;
            this.broadcastState();
            this.bot.chat(`[AI] Groq AI Chat Companion disabled.`);
            return;
        }
        // 7. AI CHAT QUESTIONS (!chat <message>, with !ask and !ai kept as aliases)
        if (lower === '!chat' || lower === '!ask') {
            this.lastInGameCommandTime = now;
            this.bot.chat(`Usage: !chat <your message or question>`);
            return;
        }
        if (lower.startsWith('!chat ') || lower.startsWith('!ask ') || lower.startsWith('!ai ')) {
            this.lastInGameCommandTime = now;
            if (!this.isAiChatActive) {
                this.bot.chat(`[AI] AI companion is currently disabled. Ask owner to enable with "!ai on".`);
                return;
            }
            const question = trimmed.replace(/^!(chat|ask|ai)\s+/i, '');
            this.replyWithAi(sender, question);
            return;
        }
        // 8. GREETINGS & MENTIONS (Triggers AI companion if enabled)
        if (lower === '!hi' || lower === '!hello' || (isMention && !trimmed.startsWith('!'))) {
            this.lastInGameCommandTime = now;
            if (this.isAiChatActive) {
                const cleaned = trimmed.replace(new RegExp(`@?${this.config.username}`, 'gi'), '').trim();
                this.replyWithAi(sender, cleaned || 'hello');
                return;
            }
            else {
                this.bot.chat(`Hello ${sender}! I am CraftBot. Use "!help" to see available commands.`);
                return;
            }
        }
        // 9. FOLLOW / COME (Available for everyone)
        if (lower.startsWith('!follow') || lower.startsWith('!come')) {
            this.lastInGameCommandTime = now;
            const parts = trimmed.split(/\s+/);
            const targetName = (isOwner && parts[1]) ? parts[1] : sender;
            this.followPlayer(targetName);
            return;
        }
        // 10. STOP / HALT / STAY (Available for everyone)
        if (lower.startsWith('!stop') || lower.startsWith('!halt') || lower.startsWith('!stay') || lower.startsWith('!pause') || lower.startsWith('!afk')) {
            this.lastInGameCommandTime = now;
            this.stopFollow();
            this.bot.chat(`Stopped following. Returned to AFK standby.`);
            return;
        }
        // 11. STATUS / INFO (Available for everyone)
        if (lower.startsWith('!status') || lower.startsWith('!info')) {
            this.lastInGameCommandTime = now;
            const pos = this.bot.entity?.position;
            const x = pos ? Math.round(pos.x) : 0;
            const y = pos ? Math.round(pos.y) : 0;
            const z = pos ? Math.round(pos.z) : 0;
            const sleepingStr = this.bot.isSleeping ? ' | Sleeping in bed 🛏️' : '';
            this.bot.chat(`HP: ${Math.round(this.bot.health || 20)}/20 | Food: ${Math.round(this.bot.food || 20)}/20 | Pos: ${x}, ${y}, ${z} (${this.bot.game.dimension})${sleepingStr}`);
            return;
        }
        // 12. OWNER-ONLY COMMANDS:
        // Transfer Ownership: !transfer <NewOwner> or !setowner <NewOwner>
        if (lower.startsWith('!transfer') || lower.startsWith('!setowner')) {
            this.lastInGameCommandTime = now;
            if (!isOwner) {
                this.bot.chat(`Sorry ${sender}, only current owner <${this.config.ownerIgn}> can transfer ownership!`);
                return;
            }
            const parts = trimmed.split(/\s+/);
            const targetOwner = parts[1]?.trim();
            if (!targetOwner) {
                this.bot.chat(`Usage: !transfer <PlayerIGN>`);
                return;
            }
            const validation = validator_1.SecurityValidator.validateUsername(targetOwner);
            if (!validation.valid || !validation.sanitized) {
                this.bot.chat(`Invalid player IGN "${targetOwner}". Ownership transfer canceled.`);
                return;
            }
            const oldOwner = this.config.ownerIgn;
            this.config.ownerIgn = validation.sanitized;
            this.onOwnerChanged?.(validation.sanitized);
            this.broadcastState();
            this.io.to(this.userId).emit('owner-updated', { slotId: this.userId, newOwner: validation.sanitized });
            this.bot.chat(`👑 [Ownership Transferred] ${oldOwner} transferred bot ownership to <${validation.sanitized}>!`);
            this.discord.notify({
                kind: 'owner_changed',
                slotId: this.userId,
                botUsername: this.config.username,
                serverLabel: `${this.config.serverIp}:${this.config.serverPort}`,
                ownerIgn: validation.sanitized,
                title: 'Ownership Transferred',
                description: `**${oldOwner}** transferred controller ownership to **${validation.sanitized}**.`,
                fields: [
                    { name: 'Previous Owner', value: `\`${oldOwner}\``, inline: true },
                    { name: 'New Owner', value: `\`${validation.sanitized}\``, inline: true },
                ],
            });
            return;
        }
        // Permanent Shutdown Command (Owner only): !shutdown bot, !poweroff bot, !terminate bot
        if (lower === '!shutdown bot' || lower === '!poweroff bot' || lower === '!terminate bot') {
            this.lastInGameCommandTime = now;
            if (!isOwner) {
                this.bot.chat(`Sorry ${sender}, only owner <${this.config.ownerIgn}> can shut down this bot!`);
                return;
            }
            this.bot.chat(`🛑 [Shutdown] Permanent shutdown initiated by owner <${this.config.ownerIgn}>. Disconnecting...`);
            setTimeout(() => this.stop(), 500);
            return;
        }
        if (lower.startsWith('!drop') || lower.startsWith('!dropall') || lower.startsWith('!toss') ||
            lower.startsWith('!eat') || lower.startsWith('!feed') ||
            lower.startsWith('!attack') || lower.startsWith('!grind') ||
            lower.startsWith('!antiafk') || lower.startsWith('!say')) {
            this.lastInGameCommandTime = now;
            if (!isOwner) {
                this.bot.chat(`Sorry ${sender}, only owner <${this.config.ownerIgn}> can use that command!`);
                return;
            }
            if (lower.startsWith('!drop') || lower.startsWith('!dropall') || lower.startsWith('!toss')) {
                this.tossAll();
                this.bot.chat(`Dropped all inventory items.`);
                return;
            }
            if (lower.startsWith('!eat') || lower.startsWith('!feed')) {
                this.triggerEatFood();
                return;
            }
            if (lower.startsWith('!attack') || lower.startsWith('!grind')) {
                this.isAutoAttackActive = !this.isAutoAttackActive;
                this.bot.chat(`Auto-attack grinder: ${this.isAutoAttackActive ? 'ENABLED' : 'DISABLED'}`);
                return;
            }
            if (lower.startsWith('!antiafk')) {
                this.isAntiAfkActive = !this.isAntiAfkActive;
                this.bot.chat(`Anti-AFK: ${this.isAntiAfkActive ? 'ENABLED' : 'DISABLED'}`);
                return;
            }
            if (lower.startsWith('!say ')) {
                const toSay = trimmed.substring(5).trim();
                if (toSay) {
                    this.bot.chat(toSay);
                }
                return;
            }
        }
    }
    /**
     * Parses whispers securely
     */
    handleWhisperFromText(text) {
        const owner = this.config.ownerIgn.trim();
        if (!owner)
            return;
        const escapedOwner = owner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`^(?:${escapedOwner}\\s+whispers to you|${escapedOwner}\\s+whispers|\\[${escapedOwner}\\s*->\\s*me\\])\\s*[:>]\\s*(.+)`, 'i');
        const match = text.match(regex);
        if (match && match[1]) {
            this.handleInGameCommand(owner, match[1].trim());
        }
    }
    /**
     * Send a chat message or slash command with input sanitization
     */
    sendChat(message) {
        if (!this.bot || this.status !== 'online')
            return;
        const sanitized = validator_1.SecurityValidator.sanitizeChatMessage(message);
        if (!sanitized.valid || !sanitized.sanitized)
            return;
        try {
            this.bot.chat(sanitized.sanitized);
        }
        catch (err) {
            console.error(`[Bot ${this.config.username}] Failed to send chat:`, err);
        }
    }
    /**
     * Tells a witty Minecraft joke in in-game chat and broadcasts it to the dashboard
     */
    async tellJoke() {
        const fallbackJokes = [
            "Why can't the Ender Dragon read a book? Because she always starts at the End!",
            "Why did the creeper cross the road? To get to the other ssssside!",
            "Why are skeletons so calm? Because nothing gets under their skin!",
            "How does Steve get his exercise? Running around the block!",
            "What is a Ghast's favorite country? The Nether-lands!",
            "Why did the zombie go to school? To improve his dead-ucation!",
            "Why don't blazes ever win at poker? They always burn through their deck!",
            "What did Steve say to the iron golem? Thanks a ton!",
            "Why was the pickaxe late for work? It had too many breaks!",
            "How do Minecraft players party? They build the roof and raise it!",
            "Why are piglins bad at sports? They always hog the ball!",
            "What do you call a witch in the sand? A sandwich!",
        ];
        let joke = null;
        if (this.groqService.hasApiKey(this.config.groqApiKey)) {
            try {
                joke = await this.groqService.generateReply({
                    sender: this.config.ownerIgn,
                    message: "Tell a short, funny 1-line Minecraft joke or pun under 100 characters.",
                    botUsername: this.config.username,
                    ownerIgn: this.config.ownerIgn,
                    customApiKey: this.config.groqApiKey,
                });
            }
            catch (e) { }
        }
        if (!joke || joke.startsWith('[AI') || joke.toLowerCase().includes('error') || joke.toLowerCase().includes('unavailable')) {
            joke = fallbackJokes[Math.floor(Math.random() * fallbackJokes.length)];
        }
        // Clean up formatting
        joke = joke.replace(/[\r\n\t]/g, ' ').trim();
        // 1. Send in Minecraft server chat if bot is online
        if (this.bot && this.status === 'online') {
            try {
                this.bot.chat(joke);
            }
            catch (err) {
                console.error(`[Bot ${this.config.username}] Failed to chat joke:`, err);
            }
        }
        // 2. Broadcast to dashboard live chat feed
        this.emitChatMessage(joke, this.config.username);
    }
    /**
     * Follow a player with pathfinder (with error boundary)
     */
    followPlayer(playerName) {
        if (!this.bot || this.status !== 'online')
            return;
        const validatedTarget = validator_1.SecurityValidator.validateUsername(playerName);
        if (!validatedTarget.valid)
            return;
        const target = this.bot.players[validatedTarget.sanitized]?.entity;
        if (!target) {
            this.bot.chat(`Cannot find player ${validatedTarget.sanitized} nearby.`);
            return;
        }
        try {
            this.isFollowing = true;
            this.targetPlayerToFollow = validatedTarget.sanitized;
            this.bot.pathfinder.setGoal(new mineflayer_pathfinder_1.goals.GoalFollow(target, 2), true);
            this.bot.chat(`Following ${validatedTarget.sanitized}...`);
        }
        catch (err) {
            console.error('Follow pathfinding error:', err);
            this.stopFollow();
        }
    }
    stopFollow() {
        if (!this.bot)
            return;
        try {
            this.isFollowing = false;
            this.targetPlayerToFollow = null;
            this.bot.pathfinder?.setGoal(null);
            this.bot.pathfinder?.stop();
            this.bot.clearControlStates();
            this.trackedDoors.clear();
            if (this.bot.entity?.position) {
                this.afkCenterPosition = this.bot.entity.position.clone();
            }
        }
        catch (err) { }
    }
    /**
     * Find nearest bed within 24 blocks, walk to it, and sleep
     */
    async goToSleep() {
        if (!this.bot || this.status !== 'online')
            return;
        if (this.bot.isSleeping) {
            this.bot.chat('I am already sleeping in bed! zzz...');
            return;
        }
        // Search for bed blocks (e.g. red_bed, white_bed, etc.)
        const bedBlock = this.bot.findBlock({
            matching: (block) => {
                return Boolean(block && block.name && block.name.endsWith('_bed'));
            },
            maxDistance: 24,
        });
        if (!bedBlock) {
            this.bot.chat('🛏️ No bed found within 24 blocks! If you need to sleep to pass the night, type "!nightskip" and I will leave for 1 minute and auto-rejoin!');
            return;
        }
        this.bot.chat(`Found a bed at (${bedBlock.position.x}, ${bedBlock.position.y}, ${bedBlock.position.z}). Walking to bed...`);
        try {
            this.stopFollow();
            const goal = new mineflayer_pathfinder_1.goals.GoalNear(bedBlock.position.x, bedBlock.position.y, bedBlock.position.z, 2);
            await this.bot.pathfinder.goto(goal);
            // Settle position
            await new Promise((r) => setTimeout(r, 250));
            await this.bot.sleep(bedBlock);
            this.bot.chat('🛏️ In bed! Goodnight everyone.');
            this.broadcastState();
        }
        catch (err) {
            const msg = (err?.message || '').toLowerCase();
            if (msg.includes('day') || msg.includes('not at night')) {
                this.bot.chat('Can only sleep at night or during thunderstorms!');
            }
            else if (msg.includes('monster')) {
                this.bot.chat('Cannot sleep now, there are monsters nearby!');
            }
            else if (msg.includes('occupied')) {
                this.bot.chat('That bed is already occupied by someone else!');
            }
            else if (msg.includes('too far')) {
                this.bot.chat('Bed is too far away to reach.');
            }
            else {
                this.bot.chat(`Could not sleep (${msg || 'error'}). Type "!nightskip" to make me leave for 1 min.`);
            }
        }
    }
    /**
     * Wake up from bed
     */
    async wakeUp() {
        if (!this.bot || this.status !== 'online')
            return;
        if (!this.bot.isSleeping) {
            this.bot.chat('I am not currently sleeping in a bed.');
            return;
        }
        try {
            await this.bot.wake();
            this.bot.chat('Woke up from bed.');
            this.broadcastState();
        }
        catch (err) {
            this.bot.chat(`Could not wake up: ${err?.message || 'error'}`);
        }
    }
    /**
     * Temporary Sleep Leave: Disconnect for 60 seconds so players can pass the night, then auto-rejoin
     */
    temporarySleepLeave(durationSeconds = 60) {
        if (this.tempLeaveTimer) {
            clearTimeout(this.tempLeaveTimer);
            this.tempLeaveTimer = null;
        }
        if (this.bot && this.status === 'online') {
            try {
                this.bot.chat(`🌙 Leaving for ${durationSeconds} seconds so players can sleep and pass the night! Rejoining automatically in 1 minute...`);
            }
            catch (e) { }
        }
        const delayMs = durationSeconds * 1000;
        this.nextRetryAt = Date.now() + delayMs;
        this.status = 'connecting';
        this.uptimeStart = 0;
        this.errorMessage = `Night Skip: Disconnected for ${durationSeconds}s so players can sleep. Rejoining in ${durationSeconds}s...`;
        this.emitChatMessage(`🌙 Night Skip activated! Leaving for ${durationSeconds}s so players can sleep. Auto-rejoining in 1 minute...`, undefined, true);
        this.tempLeaveTimer = setTimeout(() => {
            this.tempLeaveTimer = null;
            this.nextRetryAt = 0;
            if (this.isExplicitlyStopped)
                return;
            console.log(`[Bot ${this.config.username}] ${durationSeconds}s night-skip completed. Rejoining Minecraft server...`);
            this.emitChatMessage(`🌅 Night skip completed! Rejoining server now...`, undefined, true);
            this.retryNow();
        }, delayMs);
        setTimeout(() => {
            this.destroyBot();
            this.cleanup();
            this.broadcastState();
        }, 400);
        this.broadcastState();
    }
    /**
     * Change Bot Username and Rejoin in X seconds (default 10s)
     */
    changeUsernameAndRejoin(newUsername, delaySeconds = 10) {
        const validation = validator_1.SecurityValidator.validateUsername(newUsername);
        if (!validation.valid || !validation.sanitized) {
            const err = validation.error || 'Invalid Minecraft username. Must be 3-16 characters (letters, numbers, underscores).';
            this.io.to(this.userId).emit('bot-error', { slotId: this.userId, error: err });
            return { success: false, error: err };
        }
        const sanitizedName = validation.sanitized;
        if (sanitizedName.toLowerCase() === this.config.username.toLowerCase()) {
            const err = 'Bot is already using that username.';
            this.io.to(this.userId).emit('bot-error', { slotId: this.userId, error: err });
            return { success: false, error: err };
        }
        const oldName = this.config.username;
        this.config.username = sanitizedName;
        this.onUsernameChanged?.(sanitizedName);
        // Wipe Groq short-term conversation context for old username
        this.groqService.clearHistory(oldName);
        // Announce if bot is currently online in server
        if (this.bot && this.status === 'online') {
            try {
                this.bot.chat(`Changing username from ${oldName} to ${sanitizedName}. Rejoining in ${delaySeconds} seconds...`);
            }
            catch (e) { }
        }
        // Cancel existing retry timers
        this.cancelRetryTimer();
        if (this.tempLeaveTimer) {
            clearTimeout(this.tempLeaveTimer);
            this.tempLeaveTimer = null;
        }
        const delayMs = delaySeconds * 1000;
        this.nextRetryAt = Date.now() + delayMs;
        this.status = 'connecting';
        this.errorMessage = `Changing username to ${sanitizedName}. Rejoining in ${delaySeconds}s...`;
        this.isExplicitlyStopped = false;
        this.retryCount = 0;
        // Gracefully disconnect current Mineflayer bot
        if (this.bot) {
            try {
                this.bot.removeAllListeners();
                if (this.bot._client) {
                    this.bot._client.removeAllListeners();
                }
                this.bot.quit();
                this.bot = null;
            }
            catch (e) { }
        }
        this.cleanup();
        this.broadcastState();
        this.emitChatMessage(`Changing username to ${sanitizedName}. Rejoining in ${delaySeconds} seconds...`, undefined, true);
        this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            if (this.isExplicitlyStopped)
                return;
            console.log(`[Bot] Rejoining server as "${sanitizedName}" after ${delaySeconds}s name change...`);
            this.start();
        }, delayMs);
        return { success: true };
    }
    /**
     * Anti-AFK Routine
     * Performs realistic, diverse micro-actions to bypass Spigot/Paper/Essentials AFK detection:
     * - Natural looking rotations with force=true
     * - Micro-jumps (resets Spigot player-idle-timeout reliably)
     * Anti-AFK Routine:
     * 1-Block Directional Compass Patrol (North -> South -> East -> West)
     * Walks forward 1 block (~240ms), pauses 200ms to register chunk/block boundary crossing,
     * then steps back to center (~240ms).
     * Automatically recenters if drifted >1.3 blocks from anchor, ensuring 100% safety in 3x3 rooms.
     */
    startAntiAfk() {
        if (this.antiAfkInterval)
            clearInterval(this.antiAfkInterval);
        if (!this.isAntiAfkActive)
            return;
        if (this.bot?.entity?.position) {
            this.afkCenterPosition = this.bot.entity.position.clone();
        }
        // Compass directions: North (-Z, yaw=PI), South (+Z, yaw=0), East (+X, yaw=-PI/2), West (-X, yaw=PI/2)
        const cardinalDirections = [
            { name: 'North', yaw: Math.PI },
            { name: 'South', yaw: 0 },
            { name: 'East', yaw: -Math.PI / 2 },
            { name: 'West', yaw: Math.PI / 2 },
        ];
        this.antiAfkInterval = setInterval(() => {
            if (!this.bot || this.status !== 'online' || this.isFollowing || this.bot.isSleeping)
                return;
            try {
                if (!this.afkCenterPosition && this.bot.entity?.position) {
                    this.afkCenterPosition = this.bot.entity.position.clone();
                }
                const currentPos = this.bot.entity?.position;
                if (!currentPos)
                    return;
                // Drift / Off-Center Correction:
                // If the bot drifted > 1.3 blocks from anchor, steer back to center
                if (this.afkCenterPosition && currentPos.distanceTo(this.afkCenterPosition) > 1.3) {
                    const dx = this.afkCenterPosition.x - currentPos.x;
                    const dz = this.afkCenterPosition.z - currentPos.z;
                    const returnYaw = Math.atan2(-dx, -dz);
                    this.bot.look(returnYaw, 0, true);
                    if (this.bot.entity?.onGround) {
                        this.bot.setControlState('forward', true);
                        setTimeout(() => {
                            if (this.bot)
                                this.bot.setControlState('forward', false);
                        }, 250);
                    }
                    return;
                }
                // Standard Compass Step Cycle:
                const dir = cardinalDirections[this.afkDirectionIndex % cardinalDirections.length];
                this.afkDirectionIndex++;
                // 1. Face the cardinal direction with natural pitch variation (-0.15 rad to +0.15 rad)
                const naturalPitch = ((this.afkDirectionIndex % 3) - 1) * 0.15;
                this.bot.look(dir.yaw, naturalPitch, true);
                // 2. Step forward ~2.4 blocks (550ms) with occasional jump to register vertical motion
                this.bot.setControlState('forward', true);
                if (Math.random() < 0.4) {
                    this.bot.setControlState('jump', true);
                }
                setTimeout(() => {
                    if (!this.bot || this.isFollowing)
                        return;
                    this.bot.setControlState('forward', false);
                    this.bot.setControlState('jump', false);
                    // 3. Pause 250ms at destination block so server records the block transition
                    setTimeout(() => {
                        if (!this.bot || this.isFollowing)
                            return;
                        // 4. Step backward to return to center anchor
                        this.bot.setControlState('back', true);
                        setTimeout(() => {
                            if (this.bot) {
                                this.bot.setControlState('back', false);
                                // Active server keep-alive pulse: arm swing registers player interaction packet
                                this.bot.swingArm('right');
                            }
                        }, 550);
                    }, 250);
                }, 550);
            }
            catch (e) { }
        }, 7000);
    }
    setAntiAfk(enabled) {
        this.isAntiAfkActive = enabled;
        if (enabled) {
            this.startAntiAfk();
        }
        else if (this.antiAfkInterval) {
            clearInterval(this.antiAfkInterval);
            this.antiAfkInterval = null;
        }
    }
    /**
     * Scans inventory and offhand for any edible food item
     */
    findFoodInInventory() {
        if (!this.bot)
            return null;
        const banned = new Set([
            'pufferfish', 'spider_eye', 'poisonous_potato', 'rotten_flesh',
            'chorus_fruit', 'suspicious_stew'
        ]);
        const foodsRegistry = this.bot.registry?.foodsByName;
        const items = this.bot.inventory?.items() || [];
        const offhand = this.bot.inventory?.slots?.[45];
        if (offhand && !items.includes(offhand)) {
            items.push(offhand);
        }
        const commonFoods = new Set([
            'cooked_beef', 'cooked_porkchop', 'cooked_mutton', 'cooked_chicken',
            'cooked_salmon', 'cooked_cod', 'steak', 'porkchop', 'mutton', 'beef',
            'chicken', 'salmon', 'cod', 'bread', 'golden_carrot', 'golden_apple',
            'apple', 'baked_potato', 'carrot', 'melon_slice', 'sweet_berries',
            'glow_berries', 'cookie', 'pumpkin_pie', 'honey_bottle', 'mushroom_stew',
            'rabbit_stew', 'beetroot_soup', 'cooked_rabbit', 'rabbit'
        ]);
        for (const item of items) {
            if (item && item.name && !banned.has(item.name)) {
                if ((foodsRegistry && foodsRegistry[item.name]) || commonFoods.has(item.name)) {
                    return item;
                }
            }
        }
        return null;
    }
    /**
     * Autonomous Auto-Eat Watchdog
     * Checks food levels every 4 seconds. If food drops to 16 or lower (or health < 20),
     * autonomously finds food in inventory and eats.
     */
    startAutoEatWatcher() {
        if (this.autoEatWatcherInterval)
            clearInterval(this.autoEatWatcherInterval);
        if (!this.isAutoEatActive)
            return;
        this.autoEatWatcherInterval = setInterval(() => {
            if (!this.bot || this.status !== 'online' || !this.isAutoEatActive || this.isEatingFallback)
                return;
            const needsFood = this.bot.food <= 16 || (this.bot.health < 20 && this.bot.food < 20);
            if (!needsFood)
                return;
            const autoEat = this.bot.autoEat;
            if (autoEat?.isEating)
                return;
            const foodItem = this.findFoodInInventory();
            if (!foodItem)
                return;
            if (autoEat && typeof autoEat.eat === 'function') {
                autoEat.eat().catch(() => {
                    this.manualEatFood();
                });
            }
            else {
                this.manualEatFood();
            }
        }, 4000);
    }
    /**
     * Direct Eating Fallback (used if mineflayer-auto-eat plugin encounters inventory desync)
     */
    async manualEatFood() {
        if (!this.bot || this.status !== 'online' || this.isEatingFallback)
            return false;
        const food = this.findFoodInInventory();
        if (!food)
            return false;
        this.isEatingFallback = true;
        try {
            console.log(`[Bot ${this.config.username}] Auto-eating ${food.name} (Food: ${this.bot.food}/20)...`);
            this.emitChatMessage(`🍖 Auto-eating ${food.name} (Food: ${this.bot.food}/20)...`, undefined, true);
            const prevItem = this.bot.heldItem;
            await this.bot.equip(food, 'hand');
            this.bot.activateItem();
            // Minecraft eating takes 32 ticks (1.6s)
            await new Promise((resolve) => setTimeout(resolve, 1650));
            this.bot.deactivateItem();
            if (prevItem && prevItem.name !== food.name) {
                try {
                    await this.bot.equip(prevItem, 'hand');
                }
                catch (e) { }
            }
            console.log(`[Bot ${this.config.username}] Finished eating ${food.name}. Food: ${this.bot.food}/20.`);
            this.emitChatMessage(`✅ Finished eating ${food.name}. Hunger: ${this.bot.food}/20`, undefined, true);
            this.broadcastState();
            return true;
        }
        catch (err) {
            console.warn(`[Bot ${this.config.username}] Eat error:`, err?.message);
            return false;
        }
        finally {
            this.isEatingFallback = false;
        }
    }
    /**
     * Trigger eating via in-game command or dashboard
     */
    async triggerEatFood() {
        if (!this.bot || this.status !== 'online')
            return;
        const food = this.findFoodInInventory();
        if (!food) {
            this.bot.chat('No edible food found in my inventory!');
            this.emitChatMessage('⚠️ No edible food found in inventory.', undefined, true);
            return;
        }
        if (this.bot.food >= 20) {
            this.bot.chat(`I am already completely full! (${this.bot.food}/20 food)`);
            return;
        }
        const autoEat = this.bot.autoEat;
        if (autoEat && typeof autoEat.eat === 'function') {
            autoEat.eat()
                .then(() => {
                this.bot?.chat(`Ate ${food.name} from inventory.`);
            })
                .catch(() => {
                this.manualEatFood().then((ok) => {
                    if (ok)
                        this.bot?.chat(`Ate ${food.name} from inventory.`);
                });
            });
        }
        else {
            this.manualEatFood().then((ok) => {
                if (ok)
                    this.bot?.chat(`Ate ${food.name} from inventory.`);
            });
        }
    }
    /**
     * Auto-Attack for Mob Grinders
     */
    startAutoAttack() {
        if (this.autoAttackInterval)
            clearInterval(this.autoAttackInterval);
        if (!this.isAutoAttackActive)
            return;
        this.autoAttackInterval = setInterval(() => {
            if (!this.bot || this.status !== 'online' || this.bot.isSleeping)
                return;
            try {
                const mobFilter = (entity) => entity.type === 'mob' &&
                    entity.name !== 'armor_stand' &&
                    this.bot.entity.position.distanceTo(entity.position) <= 3.5;
                const target = this.bot.nearestEntity(mobFilter);
                if (target) {
                    this.bot.lookAt(target.position.offset(0, target.height * 0.6, 0))
                        .then(() => {
                        if (this.bot && target.isValid) {
                            this.bot.attack(target);
                        }
                    })
                        .catch(() => { });
                }
            }
            catch (err) { }
        }, 650);
    }
    setAutoAttack(enabled) {
        this.isAutoAttackActive = enabled;
        if (enabled) {
            this.startAutoAttack();
        }
        else if (this.autoAttackInterval) {
            clearInterval(this.autoAttackInterval);
            this.autoAttackInterval = null;
        }
    }
    setAutoEat(enabled) {
        this.isAutoEatActive = enabled;
        if (this.bot?.autoEat) {
            if (enabled) {
                this.bot.autoEat.enable();
            }
            else {
                this.bot.autoEat.disable();
            }
        }
        if (enabled) {
            this.startAutoEatWatcher();
        }
        else if (this.autoEatWatcherInterval) {
            clearInterval(this.autoEatWatcherInterval);
            this.autoEatWatcherInterval = null;
        }
        console.log(`[Bot ${this.config.username}] Auto-Eat is now ${enabled ? 'ENABLED' : 'DISABLED'}`);
    }
    /**
     * Disconnect Timer
     */
    setDisconnectTimer(minutes) {
        const validMinutes = validator_1.SecurityValidator.validateTimerMinutes(minutes);
        if (!validMinutes.valid)
            return;
        this.cancelDisconnectTimer();
        const ms = validMinutes.sanitized * 60 * 1000;
        this.disconnectTimerEnd = Date.now() + ms;
        this.disconnectTimer = setTimeout(() => {
            console.log(`[Bot ${this.config.username}] Auto-disconnect timer expired (${minutes}m). Leaving...`);
            if (this.bot) {
                try {
                    this.bot.chat(`Disconnect timer expired. Leaving game...`);
                }
                catch (e) { }
            }
            setTimeout(() => this.stop(), 500);
        }, ms);
        this.broadcastTimer();
    }
    cancelDisconnectTimer() {
        if (this.disconnectTimer) {
            clearTimeout(this.disconnectTimer);
            this.disconnectTimer = null;
            this.disconnectTimerEnd = null;
            this.broadcastTimer();
        }
    }
    broadcastTimer() {
        if (!this.disconnectTimerEnd) {
            this.io.to(this.userId).emit('timer-update', { slotId: this.userId, remainingSeconds: null });
            return;
        }
        const remainingSeconds = Math.max(0, Math.round((this.disconnectTimerEnd - Date.now()) / 1000));
        this.io.to(this.userId).emit('timer-update', { slotId: this.userId, remainingSeconds });
    }
    /**
     * Inventory Interactions with Slot Boundary Protection
     */
    async tossItem(slot, count) {
        if (!this.bot || this.status !== 'online')
            return false;
        const validSlot = validator_1.SecurityValidator.validateInventorySlot(slot);
        if (!validSlot.valid || validSlot.sanitized === undefined)
            return false;
        const targetSlot = validSlot.sanitized;
        const item = this.bot.inventory?.slots?.[targetSlot];
        if (!item)
            return false;
        const amountToToss = (count && count > 0 && count <= item.count) ? Math.floor(count) : item.count;
        try {
            if (amountToToss >= item.count) {
                // Toss the exact clicked slot (avoids dropping a different stack of the same item type)
                await this.bot.tossStack(item);
            }
            else {
                // Partial drop from the exact clicked slot: pick up stack, right-click outside N times, return remainder
                await this.bot.clickWindow(targetSlot, 0, 0);
                for (let i = 0; i < amountToToss; i++) {
                    await this.bot.clickWindow(-999, 1, 0);
                }
                if (this.bot.inventory?.selectedItem) {
                    await this.bot.clickWindow(targetSlot, 0, 0);
                }
            }
            this.broadcastInventory();
            this.emitChatMessage(`🗑️ Dropped ${amountToToss}x ${item.displayName || item.name} from slot #${targetSlot}.`, undefined, true);
            return true;
        }
        catch (err) {
            console.error('Toss error:', err);
            this.emitChatMessage(`⚠️ Failed to drop item: ${err?.message || 'inventory busy'}`, undefined, true);
            return false;
        }
    }
    async tossAll() {
        if (!this.bot || this.status !== 'online')
            return;
        try {
            const items = [...this.bot.inventory.items()];
            for (const item of items) {
                if (!this.bot || this.status !== 'online')
                    break;
                try {
                    await this.bot.tossStack(item);
                }
                catch { }
            }
            this.broadcastInventory();
            this.emitChatMessage(`🗑️ Dropped all items (${items.length} stacks).`, undefined, true);
        }
        catch (err) {
            this.emitChatMessage(`⚠️ Failed to drop all items: ${err?.message || 'error'}`, undefined, true);
        }
    }
    async equipItem(slot, destination) {
        if (!this.bot || this.status !== 'online')
            return false;
        const validSlot = validator_1.SecurityValidator.validateInventorySlot(slot);
        if (!validSlot.valid || validSlot.sanitized === undefined)
            return false;
        const targetSlot = validSlot.sanitized;
        const item = this.bot.inventory?.slots?.[targetSlot];
        if (!item)
            return false;
        try {
            await this.bot.equip(item, destination);
            this.broadcastInventory();
            this.emitChatMessage(`🛡️ Equipped ${item.displayName || item.name} → ${destination}.`, undefined, true);
            return true;
        }
        catch (err) {
            console.error('Equip error:', err);
            this.emitChatMessage(`⚠️ Failed to equip ${item.displayName || item.name} to ${destination}: ${err?.message || 'error'}`, undefined, true);
            return false;
        }
    }
    /**
     * Eat food item from specified inventory slot
     */
    async eatItem(slot) {
        if (!this.bot || this.status !== 'online')
            return false;
        const validSlot = validator_1.SecurityValidator.validateInventorySlot(slot);
        if (!validSlot.valid || validSlot.sanitized === undefined)
            return false;
        const item = this.bot.inventory?.slots?.[validSlot.sanitized];
        if (!item)
            return false;
        try {
            await this.bot.equip(item, 'hand');
            await this.bot.consume();
            this.broadcastState();
            this.broadcastInventory();
            this.emitChatMessage(`🍖 Ate ${item.displayName || item.name}.`, undefined, true);
            return true;
        }
        catch (err) {
            console.warn(`[Bot ${this.config.username}] Eat error:`, err?.message);
            this.emitChatMessage(`⚠️ Failed to eat ${item.displayName || item.name}: ${err?.message || 'error'}`, undefined, true);
            return false;
        }
    }
    /**
     * Use / Activate item from specified slot (e.g. potion, pearl, bucket)
     */
    async useItem(slot) {
        if (!this.bot || this.status !== 'online')
            return false;
        const validSlot = validator_1.SecurityValidator.validateInventorySlot(slot);
        if (!validSlot.valid || validSlot.sanitized === undefined)
            return false;
        const item = this.bot.inventory?.slots?.[validSlot.sanitized];
        if (!item)
            return false;
        try {
            await this.bot.equip(item, 'hand');
            this.bot.activateItem();
            this.broadcastInventory();
            this.emitChatMessage(`⚡ Used ${item.displayName || item.name}.`, undefined, true);
            return true;
        }
        catch (err) {
            this.emitChatMessage(`⚠️ Failed to use ${item.displayName || item.name}: ${err?.message || 'error'}`, undefined, true);
            return false;
        }
    }
    /**
     * Move / Swap item between inventory slots (main inventory or hotbar)
     */
    async moveItem(sourceSlot, destSlot) {
        if (!this.bot || this.status !== 'online')
            return false;
        const validSrc = validator_1.SecurityValidator.validateInventorySlot(sourceSlot);
        const validDest = validator_1.SecurityValidator.validateInventorySlot(destSlot);
        if (!validSrc.valid || !validDest.valid || validSrc.sanitized === undefined || validDest.sanitized === undefined) {
            return false;
        }
        const src = validSrc.sanitized;
        const dst = validDest.sanitized;
        if (src === dst)
            return true;
        const item = this.bot.inventory?.slots?.[src];
        if (!item) {
            this.emitChatMessage(`⚠️ Source slot #${src} is empty.`, undefined, true);
            return false;
        }
        try {
            await this.bot.moveSlotItem(src, dst);
            this.broadcastInventory();
            const label = (dst >= 36 && dst <= 44) ? `Hotbar Slot ${dst - 35}` : `Slot #${dst}`;
            this.emitChatMessage(`⇄ Moved ${item.displayName || item.name} → ${label}.`, undefined, true);
            return true;
        }
        catch (err) {
            console.warn(`[Bot ${this.config.username}] Move item error:`, err?.message);
            this.emitChatMessage(`⚠️ Failed to move item: ${err?.message || 'inventory busy'}`, undefined, true);
            return false;
        }
    }
    /**
     * Share item details in in-game Minecraft chat
     */
    shareItem(slot) {
        if (!this.bot || this.status !== 'online')
            return;
        const validSlot = validator_1.SecurityValidator.validateInventorySlot(slot);
        if (!validSlot.valid || validSlot.sanitized === undefined)
            return;
        const targetSlot = validSlot.sanitized;
        const item = this.bot.inventory?.slots?.[targetSlot];
        if (!item)
            return;
        try {
            const slotLabel = (targetSlot >= 36 && targetSlot <= 44) ? `Hotbar ${targetSlot - 35}` : `Slot ${targetSlot}`;
            const details = this.serializeInventoryItem(item, targetSlot);
            const display = details.customName || details.displayName || details.name;
            const healthStr = (!details.unbreakable && details.maxDurability)
                ? ` (${Math.max(0, details.maxDurability - (details.durabilityUsed || 0))}/${details.maxDurability})`
                : (details.unbreakable ? ' (Unbreakable)' : '');
            this.bot.chat(`[Inventory] ${slotLabel}: ${details.count}x ${display}${healthStr}`);
        }
        catch (e) {
            this.emitChatMessage(`⚠️ Failed to share item: ${e?.message || 'error'}`, undefined, true);
        }
    }
    extractPlainText(value) {
        if (value == null)
            return null;
        if (typeof value === 'string') {
            const trimmed = value.trim();
            if (!trimmed)
                return null;
            if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
                try {
                    return this.extractPlainText(JSON.parse(trimmed));
                }
                catch { }
            }
            return trimmed.replace(/§[0-9a-fk-or]/gi, '').slice(0, 120) || null;
        }
        if (Array.isArray(value)) {
            const joined = value.map((v) => this.extractPlainText(v) || '').join('').trim();
            return joined.slice(0, 120) || null;
        }
        if (typeof value === 'object') {
            if (value.type === 'string' && typeof value.value === 'string') {
                return this.extractPlainText(value.value);
            }
            if (value.type === 'compound' && value.value) {
                return this.extractPlainText(value.value);
            }
            const parts = [];
            if (typeof value.text === 'string')
                parts.push(value.text);
            else if (value.text) {
                const t = this.extractPlainText(value.text);
                if (t)
                    parts.push(t);
            }
            if (Array.isArray(value.extra)) {
                for (const ex of value.extra) {
                    const t = this.extractPlainText(ex);
                    if (t)
                        parts.push(t);
                }
            }
            else if (value.extra?.type === 'list' && Array.isArray(value.extra?.value?.value)) {
                for (const ex of value.extra.value.value) {
                    const t = this.extractPlainText(ex);
                    if (t)
                        parts.push(t);
                }
            }
            const out = parts.join('').replace(/§[0-9a-fk-or]/gi, '').trim();
            return out.slice(0, 120) || null;
        }
        return null;
    }
    extractEnchantments(item, registry) {
        const out = [];
        const resolveName = (raw) => {
            if (typeof raw === 'string' && raw.trim()) {
                return raw.replace(/^minecraft:/i, '').trim();
            }
            if (typeof raw === 'number' && registry?.enchantments?.[raw]?.name) {
                return String(registry.enchantments[raw].name).replace(/^minecraft:/i, '');
            }
            return null;
        };
        const parseRawList = (raw) => {
            if (!raw)
                return;
            if (Array.isArray(raw)) {
                for (const entry of raw) {
                    if (!entry || typeof entry !== 'object')
                        continue;
                    const name = resolveName(entry.name ?? entry.id);
                    const lvl = Number(entry.lvl ?? entry.level);
                    if (name && Number.isFinite(lvl) && lvl > 0) {
                        out.push({ name, level: lvl });
                    }
                }
            }
            else if (typeof raw === 'object') {
                if (Array.isArray(raw.enchantments)) {
                    parseRawList(raw.enchantments);
                }
                else if (raw.levels && typeof raw.levels === 'object') {
                    for (const [k, v] of Object.entries(raw.levels)) {
                        const name = resolveName(isNaN(Number(k)) ? k : Number(k));
                        const lvl = Number(v);
                        if (name && Number.isFinite(lvl) && lvl > 0) {
                            out.push({ name, level: lvl });
                        }
                    }
                }
            }
        };
        try {
            const compMap = item?.componentMap;
            if (compMap && typeof compMap.get === 'function') {
                const stored = compMap.get('stored_enchantments')?.data;
                const active = compMap.get('enchantments')?.data;
                parseRawList(active);
                parseRawList(stored);
            }
            if (out.length === 0 && item?.enchants) {
                parseRawList(item.enchants);
            }
        }
        catch { }
        return out.slice(0, 12);
    }
    serializeInventoryItem(item, slot) {
        const registry = this.bot?.registry;
        const compMap = item?.componentMap && typeof item.componentMap.get === 'function' ? item.componentMap : null;
        let maxDurability = typeof item.maxDurability === 'number' && item.maxDurability > 0
            ? item.maxDurability
            : undefined;
        if (compMap?.has('max_damage')) {
            const overrideMax = Number(compMap.get('max_damage')?.data);
            if (Number.isFinite(overrideMax) && overrideMax > 0) {
                maxDurability = overrideMax;
            }
        }
        let durabilityUsed;
        if (maxDurability !== undefined) {
            try {
                const used = Number(item.durabilityUsed);
                durabilityUsed = Number.isFinite(used) && used >= 0 ? used : 0;
            }
            catch {
                durabilityUsed = 0;
            }
        }
        const unbreakable = Boolean(compMap?.has('unbreakable') ||
            item?.nbt?.value?.Unbreakable?.value === 1);
        let customName;
        try {
            const parsed = this.extractPlainText(item.customName);
            if (parsed && parsed.toLowerCase() !== String(item.displayName || '').toLowerCase()) {
                customName = parsed;
            }
        }
        catch { }
        let lore;
        try {
            const rawLore = item.customLore;
            if (Array.isArray(rawLore) && rawLore.length > 0) {
                const lines = rawLore
                    .map((line) => this.extractPlainText(line))
                    .filter((l) => Boolean(l))
                    .slice(0, 4);
                if (lines.length > 0)
                    lore = lines;
            }
        }
        catch { }
        let repairCost;
        try {
            const rc = Number(item.repairCost);
            if (Number.isFinite(rc) && rc > 0)
                repairCost = rc;
        }
        catch { }
        const enchants = this.extractEnchantments(item, registry);
        const foodInfo = registry?.foodsByName?.[item.name];
        const foodPoints = (foodInfo && typeof foodInfo.foodPoints === 'number') ? foodInfo.foodPoints : undefined;
        const saturation = (foodInfo && typeof foodInfo.saturation === 'number')
            ? Math.round(foodInfo.saturation * 10) / 10
            : undefined;
        return {
            slot,
            name: item.name,
            displayName: item.displayName,
            customName,
            count: item.count,
            maxStackSize: typeof item.stackSize === 'number' && item.stackSize > 0 ? item.stackSize : undefined,
            type: item.type,
            maxDurability,
            durabilityUsed,
            unbreakable: unbreakable || undefined,
            enchants: enchants.length > 0 ? enchants : undefined,
            lore,
            repairCost,
            foodPoints,
            saturation,
        };
    }
    getInventory() {
        if (!this.bot || !this.bot.inventory)
            return [];
        try {
            return this.bot.inventory.slots
                .map((item, slot) => (item ? this.serializeInventoryItem(item, slot) : null))
                .filter(Boolean);
        }
        catch (err) {
            return [];
        }
    }
    broadcastInventory() {
        if (!this.hasConnectedClients())
            return;
        const items = this.getInventory();
        this.io.to(this.userId).emit('inventory-update', { slotId: this.userId, items });
    }
    /**
     * Phase 2 In-Game Keep-Alive Watchdog:
     * Aternos sends keep_alive packets every 15-20 seconds.
     * If the edge proxy silently drops the connection, this watchdog flags it within 22 seconds,
     * terminates the dead socket, and triggers an 8-second teardown reconnect.
     * Turnaround: 22s detection + 8s backoff = 30s (beats Aternos' 60s empty server shutdown).
     */
    startInGameWatchdog() {
        if (this.inGameWatchdogInterval) {
            clearInterval(this.inGameWatchdogInterval);
        }
        this.lastKeepAlivePacketTime = Date.now();
        this.inGameWatchdogInterval = setInterval(() => {
            if (!this.bot || this.status !== 'online')
                return;
            const elapsed = Date.now() - this.lastKeepAlivePacketTime;
            if (elapsed >= 22000) {
                console.warn(`[Bot ${this.config.username}] In-game watchdog: No server keepalive for ${(elapsed / 1000).toFixed(1)}s. Silent proxy drop detected!`);
                this.emitChatMessage(`⚠️ In-game connection lost (proxy drop). Auto-reconnecting in 8s to beat server shutdown...`, undefined, true);
                if (this.inGameWatchdogInterval) {
                    clearInterval(this.inGameWatchdogInterval);
                    this.inGameWatchdogInterval = null;
                }
                try {
                    this.bot?._client?.end('keepAliveWatchdogTimeout');
                }
                catch (e) { }
                this.handleAutoReconnect('In-game keep-alive lost (proxy dropped)');
            }
        }, 2000);
    }
    /**
     * Periodic State Broadcasting (Paused when no dashboard clients are connected to save CPU)
     */
    startStateBroadcasting() {
        if (this.stateBroadcastInterval)
            clearInterval(this.stateBroadcastInterval);
        this.stateBroadcastInterval = setInterval(() => {
            // Check if any browser client is connected to this bot's room
            if (this.hasConnectedClients()) {
                this.broadcastState();
                if (this.disconnectTimerEnd) {
                    this.broadcastTimer();
                }
            }
        }, 1000);
    }
    /**
     * Query Groq AI for an in-game reply and send to Minecraft chat
     */
    async replyWithAi(sender, question) {
        if (!this.bot || this.status !== 'online')
            return;
        try {
            let reply = await this.groqService.generateReply({
                sender,
                message: question,
                botUsername: this.config.username,
                ownerIgn: this.config.ownerIgn,
                customApiKey: this.config.groqApiKey,
            });
            // If AI failed or returned error, gracefully fall back to friendly player dialogue instead of printing error codes
            if (!reply || reply.startsWith('[AI Error]') || reply.includes('unavailable')) {
                const fallbackGreetings = [
                    `Hey ${sender}! Ready when you are.`,
                    `Hello ${sender}! Type !help to see what I can do.`,
                    `What's up ${sender}! Let's go mining.`,
                    `Hey! Protecting the base 24/7.`,
                ];
                reply = fallbackGreetings[Math.floor(Math.random() * fallbackGreetings.length)];
            }
            if (reply && this.bot && this.status === 'online') {
                this.bot.chat(reply);
            }
        }
        catch (e) {
            console.error(`[Bot ${this.config.username}] Failed to reply with AI:`, e);
        }
    }
    setOwnerIgn(newOwner) {
        const validation = validator_1.SecurityValidator.validateUsername(newOwner);
        if (!validation.valid || !validation.sanitized) {
            return { success: false, error: validation.error || 'Invalid Minecraft username.' };
        }
        this.config.ownerIgn = validation.sanitized;
        this.onOwnerChanged?.(validation.sanitized);
        this.broadcastState();
        this.io.to(this.userId).emit('owner-updated', { slotId: this.userId, newOwner: validation.sanitized });
        return { success: true, ownerIgn: validation.sanitized };
    }
    getState() {
        const isOnline = this.status === 'online';
        const uptimeSeconds = (isOnline && this.uptimeStart > 0)
            ? Math.floor((Date.now() - this.uptimeStart) / 1000)
            : 0;
        return {
            slotId: this.userId,
            status: this.status,
            username: this.config.username,
            serverIp: this.config.serverIp,
            serverPort: this.config.serverPort,
            health: isOnline ? (this.bot?.health ?? 20) : 20,
            food: isOnline ? (this.bot?.food ?? 20) : 20,
            xpLevel: isOnline ? (this.bot?.experience?.level ?? 0) : 0,
            xpProgress: isOnline ? (this.bot?.experience?.progress ?? 0) : 0,
            dimension: isOnline ? (this.bot?.game?.dimension ?? 'minecraft:overworld') : 'minecraft:overworld',
            position: (isOnline && this.bot?.entity?.position)
                ? {
                    x: Math.round(this.bot.entity.position.x * 10) / 10,
                    y: Math.round(this.bot.entity.position.y * 10) / 10,
                    z: Math.round(this.bot.entity.position.z * 10) / 10,
                }
                : { x: 0, y: 64, z: 0 },
            ping: isOnline ? (this.bot?.player?.ping ?? 0) : 0,
            uptimeSeconds,
            error: this.errorMessage,
            ownerIgn: this.config.ownerIgn,
            isAiChatActive: this.isAiChatActive,
            isSleeping: isOnline ? Boolean(this.bot?.isSleeping) : false,
            retryInfo: (this.status === 'connecting' && (this.retryTimer || this.tempLeaveTimer) && this.nextRetryAt > 0) ? {
                attempt: this.tempLeaveTimer ? 1 : this.retryCount,
                maxAttempts: this.tempLeaveTimer ? 1 : 24,
                nextRetryAt: this.nextRetryAt,
                isNightSkip: Boolean(this.tempLeaveTimer),
            } : null,
        };
    }
    broadcastState() {
        if (!this.hasConnectedClients())
            return;
        const payload = this.getState();
        this.io.to(this.userId).emit('bot-state', payload);
    }
    /**
     * Handle Disconnection & Offline Server Reconnection with Exponential Backoff
     */
    handleAutoReconnect(reason) {
        if (this.isExplicitlyStopped) {
            this.uptimeStart = 0;
            this.destroyBot();
            this.cleanup();
            this.status = 'offline';
            this.broadcastState();
            return;
        }
        // Avoid duplicate re-entry if a retry timer is already pending
        if (this.retryTimer) {
            this.status = 'connecting';
            this.broadcastState();
            return;
        }
        const lastUptime = this.formatUptime();
        this.uptimeStart = 0;
        this.destroyBot();
        this.cleanup();
        if (!this.reconnectStartedAt) {
            this.reconnectStartedAt = Date.now();
        }
        const elapsedMs = Date.now() - this.reconnectStartedAt;
        if (elapsedMs >= this.maxReconnectDurationMs) {
            // 10-Minute Retry Window Reached: Server is shut down / offline.
            // Stop the reconnection loop cleanly so it does not loop forever while server is off.
            const wasRamRefresh = this.isSilentRamRefresh;
            this.isSilentRamRefresh = false;
            const totalUptime = this.sessionStartedAt > 0 ? this.formatUptime(this.sessionStartedAt) : lastUptime;
            this.sessionStartedAt = 0;
            this.status = 'offline';
            this.nextRetryAt = 0;
            this.reconnectStartedAt = 0;
            this.errorMessage = 'Server is offline (stopped after 10 minutes of retries). Click "Retry Now" when server is back up.';
            console.log(`[Bot ${this.config.username}] Server offline after 10 minutes of retries. Stopping auto-reconnect.`);
            this.emitChatMessage(`⏹️ Server offline after 10 minutes of retries. Stopping auto-reconnect.`, undefined, true);
            this.cancelRetryTimer();
            this.broadcastState();
            this.io.to(this.userId).emit('server-offline', {
                slotId: this.userId,
                serverIp: this.config.serverIp,
                serverPort: this.config.serverPort,
                attempts: this.retryCount,
            });
            this.discord.notify({
                kind: 'offline_timeout',
                slotId: this.userId,
                botUsername: this.config.username,
                serverLabel: `${this.config.serverIp}:${this.config.serverPort}`,
                ownerIgn: this.config.ownerIgn,
                title: wasRamRefresh ? '3h RAM Refresh Interrupted — Server Offline' : 'Server Offline — Stopped Retrying',
                description: `Stopped auto-reconnect after 10 minutes without a successful connection.`,
                fields: [
                    { name: 'Total Uptime', value: totalUptime, inline: true },
                    { name: 'Attempts', value: String(this.retryCount), inline: true },
                    { name: 'Last Reason', value: reason, inline: false },
                ],
                urgent: true,
            });
            return;
        }
        // Calibrated Reconnection Delays for Aternos (Based on Mineflayer/Aternos research):
        // When a bot disconnects, Minecraft Netty threads take 8-12 seconds to save player data
        // and remove the player from the active session map (preventing "Already connected" kicks).
        // The Aternos front-end proxy also rate-limits rapid-fire handshakes under 10s.
        // 12s delay provides the required teardown window while safely beating Aternos' 60s empty pause!
        const isBootingKick = reason.toLowerCase().includes('booting') ||
            reason.toLowerCase().includes('startup') ||
            reason.toLowerCase().includes('warming');
        // First retry delay is 8s to safely beat Aternos' 60s empty server shutdown:
        // 22s watchdog detection + 8s Netty session cleanup = 30s total turnaround (30s buffer before Aternos pauses)
        const safeDelays = [8000, 15000, 20000, 30000, 45000];
        const isFast = this.retryCount < safeDelays.length;
        const delayMs = isBootingKick ? 15000 : (isFast ? safeDelays[this.retryCount] : 45000);
        const seconds = Math.round(delayMs / 1000);
        this.retryCount++;
        this.nextRetryAt = Date.now() + delayMs;
        this.status = 'connecting';
        this.errorMessage = reason;
        console.log(`[Bot ${this.config.username}] ${reason}. Reconnecting in ${seconds}s (Attempt ${this.retryCount})...`);
        this.emitChatMessage(`⚠️ ${reason} - Reconnecting in ${seconds}s (Attempt ${this.retryCount})...`, undefined, true);
        if (this.discord.shouldRelayReconnectAttempt(this.retryCount)) {
            const wasRamRefresh = this.isSilentRamRefresh;
            if (wasRamRefresh) {
                this.isSilentRamRefresh = false;
            }
            this.discord.notify({
                kind: 'reconnecting',
                slotId: this.userId,
                botUsername: this.config.username,
                serverLabel: `${this.config.serverIp}:${this.config.serverPort}`,
                ownerIgn: this.config.ownerIgn,
                title: wasRamRefresh ? '3h RAM Refresh Interrupted — Reconnecting' : 'Disconnected — Reconnecting',
                description: wasRamRefresh ? `Scheduled 3h RAM cleanup reconnect failed: ${reason}` : reason,
                fields: [
                    { name: 'Attempt', value: `#${this.retryCount}`, inline: true },
                    { name: 'Retry in', value: `${seconds}s`, inline: true },
                    { name: 'Total Uptime', value: this.sessionStartedAt > 0 ? this.formatUptime(this.sessionStartedAt) : lastUptime, inline: true },
                ],
            });
        }
        this.broadcastState();
        this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            this.nextRetryAt = 0;
            if (this.isExplicitlyStopped)
                return;
            console.log(`[Bot ${this.config.username}] Auto-reconnect attempt ${this.retryCount} to ${this.config.serverIp}:${this.config.serverPort}...`);
            this.emitChatMessage(`🔄 Attempting reconnect to ${this.config.serverIp}:${this.config.serverPort} (Attempt ${this.retryCount})...`, undefined, true);
            this.start();
        }, delayMs);
    }
    cancelRetryTimer() {
        if (this.retryTimer) {
            clearTimeout(this.retryTimer);
            this.retryTimer = null;
        }
        if (this.tempLeaveTimer) {
            clearTimeout(this.tempLeaveTimer);
            this.tempLeaveTimer = null;
        }
        if (this.proactiveReconnectTimer) {
            clearTimeout(this.proactiveReconnectTimer);
            this.proactiveReconnectTimer = null;
        }
        this.nextRetryAt = 0;
    }
    getProactiveReconnectHours() {
        const raw = process.env.PROACTIVE_RECONNECT_HOURS;
        if (raw === undefined || raw.trim() === '')
            return 3;
        const parsed = Number(raw);
        if (!Number.isFinite(parsed) || parsed <= 0)
            return 0;
        return parsed;
    }
    /**
     * Periodically disconnects and rejoins (default every 3h) so Mineflayer releases
     * accumulated chunk, entity, and pathfinder caches before low-RAM phones OOM-kill it.
     */
    scheduleProactiveReconnect() {
        if (this.proactiveReconnectTimer) {
            clearTimeout(this.proactiveReconnectTimer);
            this.proactiveReconnectTimer = null;
        }
        const hours = this.getProactiveReconnectHours();
        if (hours <= 0)
            return;
        const delayMs = Math.round(hours * 60 * 60 * 1000);
        this.proactiveReconnectTimer = setTimeout(() => {
            this.performProactiveReconnect(hours);
        }, delayMs);
    }
    performProactiveReconnect(hours) {
        this.proactiveReconnectTimer = null;
        if (this.isExplicitlyStopped || this.status !== 'online' || !this.bot)
            return;
        const reconnectDelayMs = 8000;
        this.isSilentRamRefresh = true;
        this.status = 'connecting';
        this.errorMessage = `Scheduled ${hours}h RAM refresh — rejoining in 8s...`;
        this.retryCount = 0;
        this.reconnectStartedAt = 0;
        this.uptimeStart = 0;
        this.nextRetryAt = Date.now() + reconnectDelayMs;
        console.log(`[Bot ${this.config.username}] Scheduled ${hours}h RAM-cleanup reconnect (silent on Discord unless interrupted). Rejoining in 8s...`);
        this.emitChatMessage(`🧹 Scheduled ${hours}h memory cleanup — rejoining in 8s...`, undefined, true);
        this.destroyBot();
        this.cleanup({ preserveDisconnectTimer: true });
        // Free released world/chunk objects immediately when Node runs with --expose-gc (e.g. start:phone)
        if (typeof global.gc === 'function') {
            try {
                global.gc();
            }
            catch { }
        }
        this.broadcastState();
        this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            this.nextRetryAt = 0;
            if (this.isExplicitlyStopped)
                return;
            console.log(`[Bot ${this.config.username}] Rejoining after ${hours}h RAM-cleanup refresh...`);
            this.start();
        }, reconnectDelayMs);
    }
    /**
     * User manually triggers immediate reconnection (e.g. from web UI "Retry Now" button)
     */
    retryNow() {
        this.isExplicitlyStopped = false;
        this.cancelRetryTimer();
        this.retryCount = 0;
        this.errorMessage = null;
        this.nextRetryAt = 0;
        this.cleanup();
        this.start();
    }
    /**
     * Clean up and stop bot with complete resource detachment
     */
    stop(reasonLabel) {
        const wasActive = this.status === 'online' || this.status === 'connecting';
        this.isExplicitlyStopped = true;
        this.isSilentRamRefresh = false;
        this.cancelRetryTimer();
        this.retryCount = 0;
        this.reconnectStartedAt = 0;
        this.nextRetryAt = 0;
        this.status = 'offline';
        const currentUptime = this.formatUptime();
        const totalUptime = this.sessionStartedAt > 0 ? this.formatUptime(this.sessionStartedAt) : currentUptime;
        const snap = this.getBotSnapshotFields();
        this.uptimeStart = 0;
        this.sessionStartedAt = 0;
        this.destroyBot();
        this.cleanup();
        this.broadcastState();
        let noticePromise = Promise.resolve();
        if (wasActive) {
            const fields = [
                { name: 'Total Uptime', value: totalUptime, inline: true },
            ];
            if (currentUptime !== '0s' && currentUptime !== totalUptime) {
                fields.push({ name: 'Last Connection', value: currentUptime, inline: true });
            }
            fields.push({ name: 'Last Coords', value: snap.coordStr, inline: true });
            fields.push({ name: 'Dimension', value: snap.dim, inline: true });
            noticePromise = this.discord
                .send({
                kind: 'stopped',
                slotId: this.userId,
                botUsername: this.config.username,
                serverLabel: `${this.config.serverIp}:${this.config.serverPort}`,
                ownerIgn: this.config.ownerIgn,
                title: 'Bye Bye! Disconnected',
                description: reasonLabel || 'Bot was disconnected by owner from dashboard or `!shutdown bot`.',
                fields,
            })
                .catch(() => { });
        }
        if (this.stateBroadcastInterval) {
            clearInterval(this.stateBroadcastInterval);
            this.stateBroadcastInterval = null;
        }
        return noticePromise.then(() => undefined);
    }
    cleanup(options) {
        if (this.proactiveReconnectTimer) {
            clearTimeout(this.proactiveReconnectTimer);
            this.proactiveReconnectTimer = null;
        }
        if (this.inGameWatchdogInterval) {
            clearInterval(this.inGameWatchdogInterval);
            this.inGameWatchdogInterval = null;
        }
        if (this.antiAfkInterval) {
            clearInterval(this.antiAfkInterval);
            this.antiAfkInterval = null;
        }
        if (this.autoAttackInterval) {
            clearInterval(this.autoAttackInterval);
            this.autoAttackInterval = null;
        }
        if (this.autoEatWatcherInterval) {
            clearInterval(this.autoEatWatcherInterval);
            this.autoEatWatcherInterval = null;
        }
        this.isEatingFallback = false;
        if (!options?.preserveDisconnectTimer) {
            this.cancelDisconnectTimer();
        }
        this.trackedDoors.clear();
        this.doorCooldowns.clear();
        // Wipe short-term AI conversation context on disconnect
        this.groqService.clearHistory(this.config.username);
    }
}
exports.BotInstance = BotInstance;
