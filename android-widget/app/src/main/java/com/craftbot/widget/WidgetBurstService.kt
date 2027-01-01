package com.craftbot.widget

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

data class SlotSnapshot(
    val slotId: String,
    val visualState: String, // "online" | "action" | "loading" | "offline"
    val rawStatus: String,   // "online" | "connecting" | "offline" | "error"
    val username: String,
    val health: Int,
    val food: Int,
    val reason: String,
    val hasSavedConfig: Boolean = false
)

data class DeckSnapshot(
    val slot1: SlotSnapshot,
    val slot2: SlotSnapshot
) {
    companion object {
        fun defaults(): DeckSnapshot = DeckSnapshot(
            slot1 = SlotSnapshot("bot_1", "offline", "offline", "Slot 1", 0, 0, "Tap to sync"),
            slot2 = SlotSnapshot("bot_2", "offline", "offline", "Slot 2", 0, 0, "Tap to sync")
        )
    }
}

object WidgetStateStore {
    private const val PREFS = "craftbot_widget_state"

    fun save(context: Context, snapshot: DeckSnapshot) {
        val sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        sp.edit()
            .putString("s1_vis", snapshot.slot1.visualState)
            .putString("s1_raw", snapshot.slot1.rawStatus)
            .putString("s1_name", snapshot.slot1.username)
            .putInt("s1_hp", snapshot.slot1.health)
            .putInt("s1_food", snapshot.slot1.food)
            .putString("s1_reason", snapshot.slot1.reason)
            .putBoolean("s1_cfg", snapshot.slot1.hasSavedConfig)
            .putString("s2_vis", snapshot.slot2.visualState)
            .putString("s2_raw", snapshot.slot2.rawStatus)
            .putString("s2_name", snapshot.slot2.username)
            .putInt("s2_hp", snapshot.slot2.health)
            .putInt("s2_food", snapshot.slot2.food)
            .putString("s2_reason", snapshot.slot2.reason)
            .putBoolean("s2_cfg", snapshot.slot2.hasSavedConfig)
            .apply()
    }

    fun load(context: Context): DeckSnapshot {
        val sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return DeckSnapshot(
            slot1 = SlotSnapshot(
                "bot_1",
                sp.getString("s1_vis", "offline") ?: "offline",
                sp.getString("s1_raw", "offline") ?: "offline",
                sp.getString("s1_name", "Slot 1") ?: "Slot 1",
                sp.getInt("s1_hp", 0),
                sp.getInt("s1_food", 0),
                sp.getString("s1_reason", "Tap to sync") ?: "Tap to sync",
                sp.getBoolean("s1_cfg", false)
            ),
            slot2 = SlotSnapshot(
                "bot_2",
                sp.getString("s2_vis", "offline") ?: "offline",
                sp.getString("s2_raw", "offline") ?: "offline",
                sp.getString("s2_name", "Slot 2") ?: "Slot 2",
                sp.getInt("s2_hp", 0),
                sp.getInt("s2_food", 0),
                sp.getString("s2_reason", "Tap to sync") ?: "Tap to sync",
                sp.getBoolean("s2_cfg", false)
            )
        )
    }
}

class WidgetBurstService : Service() {

    // Separate executors so STOP/START taps execute IMMEDIATELY even during an active 15s LIVE poll loop!
    private val actionExecutor = Executors.newSingleThreadExecutor()
    private val pollExecutor = Executors.newSingleThreadExecutor()

    private val burstLock = Any()
    private val burstRunning = AtomicBoolean(false)
    private val actionInFlight = AtomicBoolean(false)
    private val latestStartId = AtomicInteger(0)
    private val activeUntilMs = AtomicLong(0L)
    private val wakingUntilMs = AtomicLong(0L)
    private val wakingTimedOut = AtomicBoolean(false)
    private val pendingStartSlotIds = ConcurrentHashMap.newKeySet<String>()

    @Volatile
    private var currentSnapshot: DeckSnapshot = DeckSnapshot.defaults()

    override fun onCreate() {
        super.onCreate()
        currentSnapshot = WidgetStateStore.load(this)
        ensureChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startTinyForeground("Syncing CraftBot (15s live window)…")

        val mode = intent?.action ?: MODE_REFRESH
        synchronized(burstLock) {
            latestStartId.set(startId)
            // Extend or start the 15-second live update window on every tap
            activeUntilMs.set(System.currentTimeMillis() + BURST_DURATION_MS)
        }

        if (mode == MODE_TOGGLE_SLOT1 || mode == MODE_TOGGLE_SLOT2) {
            val slotId = if (mode == MODE_TOGGLE_SLOT1) "bot_1" else "bot_2"
            actionInFlight.set(true)
            actionExecutor.execute {
                try {
                    handleSlotToggle(slotId)
                } finally {
                    // Reset the 15s window BEFORE releasing actionInFlight so the poll loop never exits early
                    synchronized(burstLock) {
                        activeUntilMs.set(System.currentTimeMillis() + BURST_DURATION_MS)
                        actionInFlight.set(false)
                        if (burstRunning.compareAndSet(false, true)) {
                            pollExecutor.execute { runBurstLoop() }
                        }
                    }
                }
            }
        } else {
            // Immediate chip update + start poll loop
            CraftBotWidgetProvider.updateAllWidgets(this, currentSnapshot, remainingSeconds())
            synchronized(burstLock) {
                if (burstRunning.compareAndSet(false, true)) {
                    pollExecutor.execute { runBurstLoop() }
                }
            }
        }

        return START_NOT_STICKY
    }

    private fun handleSlotToggle(slotId: String) {
        val current = if (slotId == "bot_1") currentSnapshot.slot1 else currentSnapshot.slot2
        val isStopAction = current.rawStatus == "online" || current.rawStatus == "connecting"

        if (isStopAction) {
            pendingStartSlotIds.remove(slotId)
            wakingTimedOut.set(false)
            setSlotOptimistic(slotId, "loading", current.rawStatus, "Stopping…")
            val res = postJson("$BASE_URL/api/widget/stop", JSONObject().put("slotId", slotId))
            if (res != null) {
                parseDeck(res)?.let {
                    currentSnapshot = it
                    WidgetStateStore.save(this, it)
                }
            } else {
                // Daemon is unreachable (already killed or off)
                wakingUntilMs.set(0L)
                setSlotOptimistic(slotId, "offline", "offline", "Already off")
            }
        } else {
            wakingTimedOut.set(false)
            setSlotOptimistic(slotId, "loading", "connecting", "Starting…")
            val res = postJson("$BASE_URL/api/widget/start", JSONObject().put("slotId", slotId))
            if (res != null) {
                pendingStartSlotIds.remove(slotId)
                wakingUntilMs.set(0L)
                val ok = res.optBoolean("success", false)
                parseDeck(res)?.let {
                    currentSnapshot = it
                    WidgetStateStore.save(this, it)
                }
                if (!ok) {
                    val err = res.optString("error", "Open UI")
                    val shortReason = when {
                        err.contains("config", ignoreCase = true) -> "Open UI"
                        err.contains("wait", ignoreCase = true) -> "Wait 4s"
                        else -> "Start err"
                    }
                    setSlotOptimistic(slotId, "action", "offline", shortReason)
                }
            } else {
                // Daemon not reachable on 127.0.0.1:3001 -> try starting via Termux RUN_COMMAND
                val launched = tryStartTermuxDaemon()
                if (launched) {
                    pendingStartSlotIds.add(slotId)
                    wakingUntilMs.set(System.currentTimeMillis() + 14_000L)
                    setSlotOptimistic(slotId, "loading", "connecting", "Waking Termux…")
                } else {
                    pendingStartSlotIds.remove(slotId)
                    wakingUntilMs.set(0L)
                    setSlotOptimistic(slotId, "action", "offline", "Allow Termux")
                }
            }
        }

        CraftBotWidgetProvider.updateAllWidgets(this, currentSnapshot, remainingSeconds())
    }

    private fun runBurstLoop() {
        var exitStartId = -1
        try {
            while (true) {
                if (!actionInFlight.get()) {
                    val fetched = getJson("$BASE_URL/api/widget/status")
                    if (fetched != null) {
                        wakingUntilMs.set(0L)
                        wakingTimedOut.set(false)
                        val initialDeck = parseDeck(fetched)
                        if (initialDeck != null) {
                            currentSnapshot = initialDeck
                            // Complete cold 1-tap START once the Termux daemon finishes booting
                            if (pendingStartSlotIds.isNotEmpty() && !actionInFlight.get()) {
                                var activeDeck = initialDeck
                                val toStart = pendingStartSlotIds.toList()
                                for (slotId in toStart) {
                                    pendingStartSlotIds.remove(slotId)
                                    val slotSnap = if (slotId == "bot_1") activeDeck.slot1 else activeDeck.slot2
                                    if (slotSnap.rawStatus == "offline") {
                                        val startRes = postJson(
                                            "$BASE_URL/api/widget/start",
                                            JSONObject().put("slotId", slotId)
                                        )
                                        if (startRes != null) {
                                            val ok = startRes.optBoolean("success", false)
                                            parseDeck(startRes)?.let {
                                                activeDeck = it
                                                currentSnapshot = it
                                            }
                                            if (!ok) {
                                                val err = startRes.optString("error", "Open UI")
                                                val shortReason = when {
                                                    err.contains("config", ignoreCase = true) -> "Open UI"
                                                    err.contains("wait", ignoreCase = true) -> "Wait 4s"
                                                    else -> "Start err"
                                                }
                                                setSlotOptimistic(slotId, "action", "offline", shortReason)
                                                activeDeck = currentSnapshot
                                            }
                                            // Give user a fresh 15s live window to watch Yellow -> Green
                                            activeUntilMs.set(System.currentTimeMillis() + BURST_DURATION_MS)
                                        }
                                    }
                                }
                            }
                            WidgetStateStore.save(this, currentSnapshot)
                        }
                    } else {
                        val wakeEnd = wakingUntilMs.get()
                        val stillWaking = wakeEnd > 0L && System.currentTimeMillis() < wakeEnd
                        val wakeExpired = wakeEnd > 0L && System.currentTimeMillis() >= wakeEnd
                        if (wakeExpired) {
                            wakingUntilMs.set(0L)
                            wakingTimedOut.set(true)
                            pendingStartSlotIds.clear()
                        }
                        currentSnapshot = DeckSnapshot(
                            slot1 = mergeDaemonDown(currentSnapshot.slot1, stillWaking, wakeExpired || wakingTimedOut.get()),
                            slot2 = mergeDaemonDown(currentSnapshot.slot2, stillWaking, wakeExpired || wakingTimedOut.get())
                        )
                        WidgetStateStore.save(this, currentSnapshot)
                    }
                }

                val left = remainingSeconds()
                if (left <= 0 && !actionInFlight.get()) {
                    synchronized(burstLock) {
                        // Re-check under lock so a tap arriving right at 0s is never killed!
                        if (remainingSeconds() <= 0 && !actionInFlight.get()) {
                            exitStartId = latestStartId.get()
                            burstRunning.set(false)
                            CraftBotWidgetProvider.updateAllWidgets(this, currentSnapshot, 0)
                            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                            stopSelf(exitStartId)
                            return
                        }
                    }
                }

                CraftBotWidgetProvider.updateAllWidgets(this, currentSnapshot, remainingSeconds())
                try {
                    Thread.sleep(POLL_INTERVAL_MS)
                } catch (_: InterruptedException) {
                    synchronized(burstLock) {
                        exitStartId = latestStartId.get()
                        burstRunning.set(false)
                        CraftBotWidgetProvider.updateAllWidgets(this, currentSnapshot, 0)
                        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                        stopSelf(exitStartId)
                    }
                    return
                }
            }
        } catch (_: Throwable) {
            synchronized(burstLock) {
                exitStartId = latestStartId.get()
                burstRunning.set(false)
                CraftBotWidgetProvider.updateAllWidgets(this, currentSnapshot, 0)
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                stopSelf(exitStartId)
            }
        }
    }

    private fun mergeDaemonDown(
        slot: SlotSnapshot,
        stillWaking: Boolean,
        wakeFailed: Boolean
    ): SlotSnapshot {
        if (stillWaking && slot.visualState == "loading") {
            return slot
        }
        // If Termux RUN_COMMAND was sent but daemon never came up after 14s, tell user clearly
        if (wakeFailed && (slot.reason == "Waking Termux…" || slot.reason == "Check Termux")) {
            return slot.copy(
                visualState = "action",
                rawStatus = "offline",
                health = 0,
                food = 0,
                reason = "Check Termux"
            )
        }
        // Preserve red actionable messages during this burst so user can read them
        if (slot.visualState == "action" &&
            (slot.reason == "Allow Termux" || slot.reason == "Open UI" || slot.reason == "Check Termux")
        ) {
            return slot
        }
        return slot.copy(
            visualState = "offline",
            rawStatus = "offline",
            health = 0,
            food = 0,
            reason = "Daemon off"
        )
    }

    private fun setSlotOptimistic(slotId: String, visual: String, raw: String, reason: String) {
        currentSnapshot = if (slotId == "bot_1") {
            currentSnapshot.copy(
                slot1 = currentSnapshot.slot1.copy(visualState = visual, rawStatus = raw, reason = reason)
            )
        } else {
            currentSnapshot.copy(
                slot2 = currentSnapshot.slot2.copy(visualState = visual, rawStatus = raw, reason = reason)
            )
        }
        WidgetStateStore.save(this, currentSnapshot)
        CraftBotWidgetProvider.updateAllWidgets(this, currentSnapshot, remainingSeconds())
    }

    private fun tryStartTermuxDaemon(): Boolean {
        val hasPerm = ContextCompat.checkSelfPermission(
            this,
            "com.termux.permission.RUN_COMMAND"
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasPerm) return false

        val intent = Intent().apply {
            setClassName("com.termux", "com.termux.app.RunCommandService")
            action = "com.termux.RUN_COMMAND"
            putExtra("com.termux.RUN_COMMAND_PATH", "/data/data/com.termux/files/usr/bin/bash")
            putExtra(
                "com.termux.RUN_COMMAND_ARGUMENTS",
                arrayOf("/data/data/com.termux/files/home/MinecraftBot/scripts/phone.sh", "start")
            )
            putExtra("com.termux.RUN_COMMAND_WORKDIR", "/data/data/com.termux/files/home/MinecraftBot")
            putExtra("com.termux.RUN_COMMAND_BACKGROUND", true)
        }

        // Prefer startService (matches Termux RunCommandService contract and avoids ForegroundServiceDidNotStartInTimeException)
        return try {
            startService(intent) != null
        } catch (_: IllegalStateException) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(intent) != null
                } else {
                    false
                }
            } catch (_: Exception) {
                false
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun remainingSeconds(): Int {
        val diff = activeUntilMs.get() - System.currentTimeMillis()
        return if (diff <= 0) 0 else ((diff + 999L) / 1000L).toInt().coerceAtMost(15)
    }

    private fun parseDeck(obj: JSONObject): DeckSnapshot? {
        val b1 = obj.optJSONObject("bot_1") ?: return null
        val b2 = obj.optJSONObject("bot_2") ?: return null
        return DeckSnapshot(parseSlot(b1, "bot_1"), parseSlot(b2, "bot_2"))
    }

    private fun parseSlot(o: JSONObject, fallbackId: String): SlotSnapshot {
        return SlotSnapshot(
            slotId = o.optString("slotId", fallbackId),
            visualState = o.optString("visualState", "offline"),
            rawStatus = o.optString("status", "offline"),
            username = o.optString("username", if (fallbackId == "bot_1") "Slot 1" else "Slot 2"),
            health = o.optInt("health", 0),
            food = o.optInt("food", 0),
            reason = o.optString("reason", ""),
            hasSavedConfig = o.optBoolean("hasSavedConfig", false)
        )
    }

    private fun getJson(urlStr: String): JSONObject? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 2000
                readTimeout = 2000
            }
            if (conn.responseCode in 200..299) {
                JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
            } else null
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    private fun postJson(urlStr: String, body: JSONObject): JSONObject? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 2500
                readTimeout = 4500
                setRequestProperty("Content-Type", "application/json")
            }
            OutputStreamWriter(conn.outputStream).use { it.write(body.toString()) }
            val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
            if (stream != null) JSONObject(stream.bufferedReader().use { it.readText() }) else null
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val mgr = getSystemService(NotificationManager::class.java)
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Widget Sync (15s burst)",
                NotificationManager.IMPORTANCE_MIN
            ).apply {
                setShowBadge(false)
                description = "Brief silent sync indicator shown only for 15s after tapping the widget."
            }
            mgr.createNotificationChannel(channel)
        }
    }

    private fun startTinyForeground(text: String) {
        val notif: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.dot_online)
            .setContentTitle("CraftBot Widget")
            .setContentText(text)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setSilent(true)
            .setOngoing(true)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE)
        } else {
            startForeground(NOTIF_ID, notif)
        }
    }

    override fun onDestroy() {
        actionExecutor.shutdownNow()
        pollExecutor.shutdownNow()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val MODE_REFRESH = "com.craftbot.widget.MODE_REFRESH"
        const val MODE_TOGGLE_SLOT1 = "com.craftbot.widget.MODE_TOGGLE_SLOT1"
        const val MODE_TOGGLE_SLOT2 = "com.craftbot.widget.MODE_TOGGLE_SLOT2"

        private const val BASE_URL = "http://127.0.0.1:3001"
        private const val CHANNEL_ID = "craftbot_widget_sync"
        private const val NOTIF_ID = 4107
        private const val BURST_DURATION_MS = 15_000L
        private const val POLL_INTERVAL_MS = 2_000L
    }
}
