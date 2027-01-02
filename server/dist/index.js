"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const http_1 = __importDefault(require("http"));
const net_1 = __importDefault(require("net"));
const os_1 = __importDefault(require("os"));
const socket_io_1 = require("socket.io");
const cors_1 = __importDefault(require("cors"));
const path_1 = __importDefault(require("path"));
const dotenv_1 = __importDefault(require("dotenv"));
const BotManager_1 = require("./bot/BotManager");
const versionUtils_1 = require("./bot/versionUtils");
const DiscordNotifier_1 = require("./notifications/DiscordNotifier");
const BatteryMonitor_1 = require("./notifications/BatteryMonitor");
const validator_1 = require("./security/validator");
dotenv_1.default.config({ path: path_1.default.resolve(__dirname, '../../.env') });
dotenv_1.default.config();
const isTermuxOrAndroid = process.platform === 'android' ||
    Boolean(process.env.TERMUX_VERSION) ||
    Boolean(process.env.ANDROID_ROOT) ||
    Boolean(process.env.PREFIX && process.env.PREFIX.includes('com.termux'));
const app = (0, express_1.default)();
const server = http_1.default.createServer(app);
const PORT = process.env.PORT
    ? parseInt(process.env.PORT, 10)
    : (process.platform === 'win32' || isTermuxOrAndroid ? 3001 : 80);
const rateLimiter = new validator_1.RateLimiter();
// 1. Disable identifying Express headers
app.disable('x-powered-by');
// 2. Comprehensive Security Headers Middleware
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-XSS-Protection', '0');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (process.env.NODE_ENV === 'production') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    res.setHeader('Content-Security-Policy', [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "connect-src 'self' ws: wss: https: http://localhost:* ws://localhost:*",
        "img-src 'self' data: https: blob:",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "frame-src 'self'",
    ].join('; '));
    next();
});
// 3. Intelligent CORS Policy
const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map((s) => s.trim().toLowerCase())
    : [];
const isOriginAllowed = (origin) => {
    if (!origin)
        return true;
    const lower = origin.toLowerCase();
    if (allowedOrigins.length > 0 && allowedOrigins.includes(lower)) {
        return true;
    }
    // Allow localhost & 127.0.0.1 for development
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(lower)) {
        return true;
    }
    // Allow Render hosting domains (*.onrender.com)
    if (/^https:\/\/[a-z0-9\-]+\.onrender\.com$/.test(lower)) {
        return true;
    }
    return true; // Zero-auth public access enabled
};
const corsOptions = {
    origin: (origin, callback) => {
        if (isOriginAllowed(origin)) {
            callback(null, true);
        }
        else {
            callback(new Error(`CORS blocked: Origin ${origin} not permitted.`));
        }
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    credentials: true,
};
app.use((0, cors_1.default)(corsOptions));
app.use(express_1.default.json({ limit: '100kb' }));
// Helper to extract client IP
const getClientIp = (req) => {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string') {
        return forwarded.split(',')[0].trim();
    }
    return req.socket.remoteAddress || 'unknown';
};
// Global API Rate Limiter
app.use('/api', (req, res, next) => {
    const ip = getClientIp(req);
    if (!rateLimiter.isAllowed(`api_general:${ip}`, 120, 60000)) {
        return res.status(429).json({ error: 'Too many requests. Please slow down.' });
    }
    next();
});
// Setup Socket.io
const io = new socket_io_1.Server(server, {
    cors: {
        origin: (origin, callback) => {
            if (isOriginAllowed(origin)) {
                callback(null, true);
            }
            else {
                callback(new Error(`CORS blocked: Origin ${origin} not permitted.`));
            }
        },
        methods: ['GET', 'POST'],
        credentials: true,
    },
    pingTimeout: 30000,
    pingInterval: 15000,
});
const botManager = new BotManager_1.BotManager(io);
// Keep-Alive Health Endpoint for UptimeRobot (also revives any active bots if offline!)
app.get('/health', (req, res) => {
    const check = botManager.checkAndReviveSlots();
    const battery = BatteryMonitor_1.BatteryMonitor.getInstance().getLastReading();
    res.json({
        status: 'online',
        service: 'craftbot-daemon',
        uptime: Math.floor(process.uptime()),
        timestamp: Date.now(),
        slots: check.slots,
        ...(battery ? { battery } : {}),
    });
});
// Read-only status endpoint for the lightweight Android home-screen widget
app.get('/api/widget/status', (req, res) => {
    res.json(botManager.getWidgetStatus());
});
const isLoopbackRequest = (req) => {
    const addr = req.socket.remoteAddress || '';
    return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
};
// Loopback-only widget action: stop slot (or all) cleanly so Discord receives Bye Bye + Total Uptime
app.post('/api/widget/stop', async (req, res) => {
    if (!isLoopbackRequest(req)) {
        return res.status(403).json({ error: 'Widget control is restricted to localhost (127.0.0.1).' });
    }
    const slot = req.body?.slotId;
    if (slot === 'bot_1' || slot === 'bot_2') {
        await botManager.stopBotAsync(slot, 'Stopped from Android home-screen widget.');
    }
    else {
        await botManager.stopAll('Stopped from Android home-screen widget.');
    }
    return res.json({ success: true, ...botManager.getWidgetStatus() });
});
// Loopback-only widget action: restart a saved slot directly when daemon is already running
app.post('/api/widget/start', (req, res) => {
    if (!isLoopbackRequest(req)) {
        return res.status(403).json({ error: 'Widget control is restricted to localhost (127.0.0.1).' });
    }
    const slotId = req.body?.slotId === 'bot_2' ? 'bot_2' : 'bot_1';
    const result = botManager.startSavedSlot(slotId);
    return res.status(result.success ? 200 : 400).json({ ...result, ...botManager.getWidgetStatus() });
});
// Supported Minecraft Java versions reported dynamically from installed mineflayer / minecraft-data
app.get('/api/versions', (req, res) => {
    res.json((0, versionUtils_1.getSupportedVersionsInfo)());
});
// Diagnostic endpoint to test direct TCP connectivity from cloud host
app.get('/api/test-connect', (req, res) => {
    const host = req.query.host || 'play.hypixel.net';
    const port = parseInt(req.query.port || '25565', 10);
    const hostVal = validator_1.SecurityValidator.validateServerHost(host);
    if (!hostVal.valid || !hostVal.sanitized) {
        return res.status(400).json({ error: hostVal.error });
    }
    const portVal = validator_1.SecurityValidator.validatePort(port);
    if (!portVal.valid || !portVal.sanitized) {
        return res.status(400).json({ error: portVal.error });
    }
    const startTime = Date.now();
    let finished = false;
    const sock = net_1.default.connect(portVal.sanitized, hostVal.sanitized, () => {
        if (finished)
            return;
        finished = true;
        const elapsed = Date.now() - startTime;
        sock.destroy();
        return res.json({ success: true, host: hostVal.sanitized, port: portVal.sanitized, elapsedMs: elapsed });
    });
    sock.setTimeout(6000);
    sock.on('timeout', () => {
        if (finished)
            return;
        finished = true;
        sock.destroy();
        return res.json({ success: false, host: hostVal.sanitized, port: portVal.sanitized, error: 'TCP connection timed out after 6 seconds' });
    });
    sock.on('error', (err) => {
        if (finished)
            return;
        finished = true;
        return res.json({ success: false, host: hostVal.sanitized, port: portVal.sanitized, error: err.message, code: err.code });
    });
});
// Serve static frontend
const clientDistPath = path_1.default.resolve(__dirname, '../../client/dist');
app.use(express_1.default.static(clientDistPath, {
    dotfiles: 'ignore',
    index: 'index.html',
}));
// Zero-Auth Socket.io Handler
io.on('connection', (socket) => {
    // Join both bot rooms so the client receives live updates from both bots
    socket.join('bot_1');
    socket.join('bot_2');
    console.log(`[Socket] Client connected (${socket.id}). Joined bot_1 and bot_2 rooms.`);
    // Send initial slots state immediately
    socket.emit('init-slots', botManager.getAllSlotsState());
    // Also push active inventory if bot is already online
    const b1 = botManager.getBot('bot_1');
    if (b1) {
        socket.emit('bot-state', b1.getState());
        socket.emit('inventory-update', { slotId: 'bot_1', items: b1.getInventory() });
    }
    const b2 = botManager.getBot('bot_2');
    if (b2) {
        socket.emit('bot-state', b2.getState());
        socket.emit('inventory-update', { slotId: 'bot_2', items: b2.getInventory() });
    }
    // Helper to extract target slot
    const getSlot = (data) => {
        return (data && (data.slotId === 'bot_2' || data.slot === 'bot_2')) ? 'bot_2' : 'bot_1';
    };
    // Event: Spawn / Start Bot with validation
    socket.on('start-bot', (data) => {
        const slotId = getSlot(data);
        const { host, port } = validator_1.SecurityValidator.cleanServerAddressAndPort(data.serverIp, data.serverPort);
        const cleanedVersion = (data.version && data.version !== 'auto')
            ? data.version
            : undefined;
        const config = {
            username: data.username,
            serverIp: host,
            serverPort: port,
            authPassword: data.authPassword,
            version: cleanedVersion,
            ownerIgn: data.ownerIgn || 'Player',
            autoEat: data.autoEat,
            antiAfk: data.antiAfk,
            autoAttack: data.autoAttack,
            isAiChatActive: data.isAiChatActive,
        };
        const result = botManager.startBot(slotId, config);
        if (!result.success) {
            socket.emit('bot-error', { slotId, error: result.error });
        }
    });
    // Event: Stop Bot
    socket.on('stop-bot', (data) => {
        const slotId = getSlot(data);
        botManager.stopBot(slotId);
    });
    // Event: Retry connection manually
    socket.on('retry-connect', (data) => {
        const slotId = getSlot(data);
        const existing = botManager.getBot(slotId);
        if (existing) {
            existing.retryNow();
        }
    });
    // Event: Send In-Game Chat / Command
    socket.on('send-chat', (data) => {
        const slotId = typeof data === 'object' ? getSlot(data) : 'bot_1';
        const text = typeof data === 'object' ? data.text : data;
        const chatRateKey = `chat:${socket.id}:${slotId}`;
        if (!rateLimiter.isAllowed(chatRateKey, 3, 1000)) {
            socket.emit('chat-message', {
                slotId,
                id: Math.random().toString(36).substring(2, 9),
                sender: 'System',
                text: 'Chat rate limit reached. Slow down!',
                timestamp: Date.now(),
                isSystem: true,
            });
            return;
        }
        const bot = botManager.getBot(slotId);
        if (bot && typeof text === 'string') {
            bot.sendChat(text);
        }
    });
    // Event: Trigger AI Joke in Chat
    socket.on('tell-joke', async (data) => {
        const slotId = getSlot(data);
        const bot = botManager.getBot(slotId);
        if (bot) {
            await bot.tellJoke();
        }
    });
    // Event: Toggle Anti-AFK
    socket.on('toggle-anti-afk', (data) => {
        const slotId = getSlot(data);
        const enabled = typeof data?.enabled === 'boolean' ? data.enabled : Boolean(data);
        const bot = botManager.getBot(slotId);
        if (bot) {
            bot.setAntiAfk(enabled);
        }
    });
    // Event: Toggle Auto-Eat
    socket.on('toggle-auto-eat', (data) => {
        const slotId = getSlot(data);
        const enabled = typeof data?.enabled === 'boolean' ? data.enabled : Boolean(data);
        const bot = botManager.getBot(slotId);
        if (bot) {
            bot.setAutoEat(enabled);
        }
    });
    // Event: Toggle Auto-Attack
    socket.on('toggle-auto-attack', (data) => {
        const slotId = getSlot(data);
        const enabled = typeof data?.enabled === 'boolean' ? data.enabled : Boolean(data);
        const bot = botManager.getBot(slotId);
        if (bot) {
            bot.setAutoAttack(enabled);
        }
    });
    // Event: Toggle AI Chat
    socket.on('toggle-ai-chat', (data) => {
        const slotId = getSlot(data);
        const enabled = typeof data?.enabled === 'boolean' ? data.enabled : Boolean(data);
        const bot = botManager.getBot(slotId);
        if (bot) {
            bot.isAiChatActive = enabled;
            bot.broadcastState();
        }
    });
    // Event: Bed Sleep Navigation
    socket.on('bot-sleep', (data) => {
        const slotId = getSlot(data);
        const bot = botManager.getBot(slotId);
        if (bot) {
            bot.goToSleep();
        }
    });
    // Event: Wake up from Bed
    socket.on('bot-wake', (data) => {
        const slotId = getSlot(data);
        const bot = botManager.getBot(slotId);
        if (bot) {
            bot.wakeUp();
        }
    });
    // Event: Night Skip
    socket.on('bot-night-skip', (data) => {
        const slotId = getSlot(data);
        const bot = botManager.getBot(slotId);
        if (bot) {
            bot.temporarySleepLeave(60);
        }
    });
    // Event: Follow Player
    socket.on('follow-player', (data) => {
        const slotId = getSlot(data);
        const target = typeof data?.target === 'string' ? data.target : data;
        const bot = botManager.getBot(slotId);
        if (bot && typeof target === 'string') {
            bot.followPlayer(target);
        }
    });
    // Event: Stop Following
    socket.on('stop-follow', (data) => {
        const slotId = getSlot(data);
        const bot = botManager.getBot(slotId);
        if (bot) {
            bot.stopFollow();
        }
    });
    // Event: Change Bot Username
    socket.on('change-bot-username', (data) => {
        const slotId = getSlot(data);
        const newUsername = typeof data?.newUsername === 'string' ? data.newUsername : data;
        const bot = botManager.getBot(slotId);
        if (!bot) {
            socket.emit('bot-error', { slotId, error: 'No active bot found to rename.' });
            return;
        }
        const result = bot.changeUsernameAndRejoin(newUsername, 10);
        if (!result.success) {
            socket.emit('bot-error', { slotId, error: result.error || 'Failed to rename bot.' });
        }
    });
    // Event: Update Authorized Controller (Owner IGN) across active/saved bots
    socket.on('update-owner', (data) => {
        const newOwner = typeof data?.newOwner === 'string' ? data.newOwner : data;
        const targetSlot = data?.slotId === 'bot_1' || data?.slotId === 'bot_2' ? data.slotId : undefined;
        const result = botManager.updateOwnerIgn(typeof newOwner === 'string' ? newOwner : '', targetSlot);
        if (!result.success) {
            socket.emit('bot-error', {
                slotId: targetSlot || 'bot_1',
                error: result.error || 'Invalid controller username.',
            });
        }
    });
    // Event: Toss Item
    socket.on('toss-item', (data) => {
        const slotId = getSlot(data);
        const bot = botManager.getBot(slotId);
        if (bot && typeof data?.slot === 'number') {
            const slotValidation = validator_1.SecurityValidator.validateInventorySlot(data.slot);
            if (slotValidation.valid && slotValidation.sanitized !== undefined) {
                bot.tossItem(slotValidation.sanitized, data.count);
            }
        }
    });
    // Event: Equip Item
    const VALID_EQUIP_DESTS = new Set(['hand', 'off-hand', 'head', 'torso', 'legs', 'feet']);
    socket.on('equip-item', (data) => {
        const slotId = getSlot(data);
        const bot = botManager.getBot(slotId);
        if (bot && typeof data?.slot === 'number' && typeof data?.destination === 'string' && VALID_EQUIP_DESTS.has(data.destination)) {
            const slotValidation = validator_1.SecurityValidator.validateInventorySlot(data.slot);
            if (slotValidation.valid && slotValidation.sanitized !== undefined) {
                bot.equipItem(slotValidation.sanitized, data.destination);
            }
        }
    });
    // Event: Toss All
    socket.on('toss-all', (data) => {
        const slotId = getSlot(data);
        const bot = botManager.getBot(slotId);
        if (bot) {
            bot.tossAll();
        }
    });
    // Event: Eat Item
    socket.on('eat-item', (data) => {
        const slotId = getSlot(data);
        const itemSlot = typeof data?.slot === 'number' ? data.slot : data;
        const bot = botManager.getBot(slotId);
        if (bot && typeof itemSlot === 'number') {
            const slotValidation = validator_1.SecurityValidator.validateInventorySlot(itemSlot);
            if (slotValidation.valid && slotValidation.sanitized !== undefined) {
                bot.eatItem(slotValidation.sanitized);
            }
        }
    });
    // Event: Use Item
    socket.on('use-item', (data) => {
        const slotId = getSlot(data);
        const itemSlot = typeof data?.slot === 'number' ? data.slot : data;
        const bot = botManager.getBot(slotId);
        if (bot && typeof itemSlot === 'number') {
            const slotValidation = validator_1.SecurityValidator.validateInventorySlot(itemSlot);
            if (slotValidation.valid && slotValidation.sanitized !== undefined) {
                bot.useItem(slotValidation.sanitized);
            }
        }
    });
    // Event: Move Item
    socket.on('move-item', (data) => {
        const slotId = getSlot(data);
        const bot = botManager.getBot(slotId);
        if (bot && typeof data?.sourceSlot === 'number' && typeof data?.destSlot === 'number') {
            const srcValidation = validator_1.SecurityValidator.validateInventorySlot(data.sourceSlot);
            const dstValidation = validator_1.SecurityValidator.validateInventorySlot(data.destSlot);
            if (srcValidation.valid && dstValidation.valid && srcValidation.sanitized !== undefined && dstValidation.sanitized !== undefined) {
                bot.moveItem(srcValidation.sanitized, dstValidation.sanitized);
            }
        }
    });
    // Event: Share Item
    socket.on('share-item', (data) => {
        const slotId = getSlot(data);
        const itemSlot = typeof data?.slot === 'number' ? data.slot : data;
        const bot = botManager.getBot(slotId);
        if (bot && typeof itemSlot === 'number') {
            const slotValidation = validator_1.SecurityValidator.validateInventorySlot(itemSlot);
            if (slotValidation.valid && slotValidation.sanitized !== undefined) {
                bot.shareItem(slotValidation.sanitized);
            }
        }
    });
    // Event: Set Auto-Disconnect Timer
    socket.on('set-timer', (data) => {
        const slotId = getSlot(data);
        const minutes = typeof data?.minutes === 'number' ? data.minutes : data;
        const bot = botManager.getBot(slotId);
        if (!bot)
            return;
        const timerValidation = validator_1.SecurityValidator.validateTimerMinutes(minutes);
        if (timerValidation.valid && timerValidation.sanitized !== undefined) {
            bot.setDisconnectTimer(timerValidation.sanitized);
        }
        else {
            socket.emit('bot-error', { slotId, error: timerValidation.error || 'Invalid timer duration.' });
        }
    });
    // Event: Cancel Auto-Disconnect Timer
    socket.on('cancel-timer', (data) => {
        const slotId = getSlot(data);
        const bot = botManager.getBot(slotId);
        if (bot) {
            bot.cancelDisconnectTimer();
        }
    });
    socket.on('disconnect', () => {
        console.log(`[Socket] Client disconnected (${socket.id}). Bots remain active in background.`);
    });
});
// Fallback to client index.html for SPA routing (also wakes up active bots on ping to root!)
app.get('*', (req, res) => {
    botManager.checkAndReviveSlots();
    res.sendFile(path_1.default.join(clientDistPath, 'index.html'));
});
// Centralized Express Error Handler
app.use((err, req, res, next) => {
    console.error('[CraftBot Express Error]:', err?.message || err);
    const status = typeof err?.status === 'number' ? err.status : 500;
    res.status(status).json({
        error: status === 500 ? 'Internal Server Error' : (err?.message || 'Request processing failed.'),
    });
});
const getLanUrls = (port) => {
    const urls = [];
    try {
        const nets = os_1.default.networkInterfaces();
        for (const iface of Object.values(nets)) {
            if (!iface)
                continue;
            for (const addr of iface) {
                const isIPv4 = addr.family === 'IPv4' || addr.family === 4;
                if (isIPv4 && !addr.internal) {
                    urls.push(`http://${addr.address}:${port}`);
                }
            }
        }
    }
    catch {
        // Restricted Android network interface listing; localhost URL is still valid
    }
    return urls;
};
process.on('unhandledRejection', (reason) => {
    console.error('[CraftBot] Unhandled promise rejection:', reason?.message || reason);
});
process.on('uncaughtException', (err) => {
    const msg = String(err?.message || err || '');
    // Mineflayer's async connect_allowed callback throws when a server reports an unsupported future version
    if (msg.includes('is not supported, no data for version') || msg.includes('Failed to read')) {
        console.error('[CraftBot] Caught protocol/version error (daemon kept alive):', msg);
        return;
    }
    console.error('[CraftBot] Fatal uncaught exception:', err);
    process.exit(1);
});
let fallbackAttempted = false;
server.on('error', (err) => {
    if (err.code === 'EACCES' && PORT === 80 && !fallbackAttempted) {
        fallbackAttempted = true;
        console.warn(`[CraftBot] Port 80 permission denied, falling back to 3001...`);
        server.listen(3001, '0.0.0.0');
    }
    else {
        console.error(`[CraftBot] Server error:`, err);
    }
});
server.listen(PORT, '0.0.0.0', () => {
    const addr = server.address();
    const activePort = (addr && typeof addr === 'object') ? addr.port : PORT;
    const lanUrls = getLanUrls(activePort);
    console.log(`===============================================`);
    console.log(` CraftBot 24/7 Daemon Running!`);
    console.log(` Mode: ${process.env.NODE_ENV || 'development'}`);
    console.log(` On this device:  http://127.0.0.1:${activePort}`);
    for (const url of lanUrls) {
        console.log(` On local Wi-Fi:  ${url}`);
    }
    console.log(` Health check:    http://127.0.0.1:${activePort}/health`);
    console.log(` Dual-Bot Slot System: Active & Online`);
    if (DiscordNotifier_1.DiscordNotifier.getInstance().isConfigured()) {
        console.log(` Discord Webhook: Enabled`);
    }
    else if (process.env.DISCORD_WEBHOOK_URL) {
        console.warn(` Discord Webhook: Disabled (invalid DISCORD_WEBHOOK_URL format)`);
    }
    BatteryMonitor_1.BatteryMonitor.getInstance().start(isTermuxOrAndroid);
    console.log(` (Safe to close browser UI — bots keep running)`);
    console.log(`===============================================`);
    // Automated 3-Minute Self-Ping: Keeps Render Free Tier awake and prevents CPU throttling
    const renderExternalUrl = process.env.RENDER_EXTERNAL_URL;
    if (renderExternalUrl) {
        const PING_INTERVAL_MS = 3 * 60 * 1000; // 3 minutes (keeps event loop warm to prevent Minecraft keep-alive timeouts)
        setInterval(async () => {
            try {
                const pingUrl = `${renderExternalUrl.replace(/\/+$/, '')}/health`;
                const res = await fetch(pingUrl);
                console.log(`[Keep-Alive Self-Ping] Status: ${res.status}`);
            }
            catch (err) {
                console.warn(`[Keep-Alive Self-Ping] Failed:`, err?.message || err);
            }
        }, PING_INTERVAL_MS);
        console.log(`[Keep-Alive] Self-ping active every 3 minutes for ${renderExternalUrl}/health`);
    }
});
