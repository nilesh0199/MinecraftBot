package com.craftbot.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews
import androidx.core.content.ContextCompat

class CraftBotWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        // Keep widget paused on idle boot/update — zero background polling until user taps!
        val last = WidgetStateStore.load(context)
        for (id in appWidgetIds) {
            appWidgetManager.updateAppWidget(id, buildRemoteViews(context, last, liveSecondsLeft = 0))
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        when (intent.action) {
            ACTION_REFRESH -> startBurst(context, WidgetBurstService.MODE_REFRESH)
            ACTION_SLOT1 -> startBurst(context, WidgetBurstService.MODE_TOGGLE_SLOT1)
            ACTION_SLOT2 -> startBurst(context, WidgetBurstService.MODE_TOGGLE_SLOT2)
        }
    }

    private fun startBurst(context: Context, mode: String) {
        val svc = Intent(context, WidgetBurstService::class.java).apply {
            action = mode
        }
        try {
            ContextCompat.startForegroundService(context, svc)
        } catch (_: Exception) {
            try {
                context.startService(svc)
            } catch (_: Exception) {
                // Ignore if OS strictly denied start
            }
        }
    }

    companion object {
        const val ACTION_REFRESH = "com.craftbot.widget.ACTION_REFRESH"
        const val ACTION_SLOT1 = "com.craftbot.widget.ACTION_SLOT1"
        const val ACTION_SLOT2 = "com.craftbot.widget.ACTION_SLOT2"
        const val DASHBOARD_URL = "http://127.0.0.1:3001"

        fun updateAllWidgets(context: Context, snapshot: DeckSnapshot, liveSecondsLeft: Int) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, CraftBotWidgetProvider::class.java))
            if (ids.isEmpty()) return
            val views = buildRemoteViews(context, snapshot, liveSecondsLeft)
            for (id in ids) {
                manager.updateAppWidget(id, views)
            }
        }

        private fun broadcastIntent(context: Context, action: String, reqCode: Int): PendingIntent {
            val intent = Intent(context, CraftBotWidgetProvider::class.java).apply {
                this.action = action
            }
            return PendingIntent.getBroadcast(
                context,
                reqCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        private fun openUiIntent(context: Context): PendingIntent {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(DASHBOARD_URL)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            return PendingIntent.getActivity(
                context,
                200,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        private fun buildRemoteViews(
            context: Context,
            snapshot: DeckSnapshot,
            liveSecondsLeft: Int
        ): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.widget_dual_deck)

            // Header live/paused chip
            if (liveSecondsLeft > 0) {
                views.setTextViewText(R.id.btn_sync_chip, "LIVE ${liveSecondsLeft}s")
                views.setTextColor(R.id.btn_sync_chip, 0xFF7DD3FC.toInt())
                views.setInt(R.id.btn_sync_chip, "setBackgroundResource", R.drawable.bg_chip_live)
            } else {
                views.setTextViewText(R.id.btn_sync_chip, "PAUSED · Tap")
                views.setTextColor(R.id.btn_sync_chip, 0xFFCBD5E1.toInt())
                views.setInt(R.id.btn_sync_chip, "setBackgroundResource", R.drawable.bg_chip_paused)
            }

            // Tapping anywhere on root, chip, or card refreshes + activates 15s live window
            val refreshPi = broadcastIntent(context, ACTION_REFRESH, 100)
            views.setOnClickPendingIntent(R.id.widget_root, refreshPi)
            views.setOnClickPendingIntent(R.id.btn_sync_chip, refreshPi)
            views.setOnClickPendingIntent(R.id.slot1_card, refreshPi)
            views.setOnClickPendingIntent(R.id.slot2_card, refreshPi)
            views.setOnClickPendingIntent(R.id.btn_open_ui, openUiIntent(context))

            bindSlot(
                views = views,
                slot = snapshot.slot1,
                cardId = R.id.slot1_card,
                dotId = R.id.slot1_dot,
                nameId = R.id.slot1_name,
                statusId = R.id.slot1_status,
                statsId = R.id.slot1_stats,
                btnId = R.id.slot1_btn,
                btnPi = broadcastIntent(context, ACTION_SLOT1, 101)
            )

            bindSlot(
                views = views,
                slot = snapshot.slot2,
                cardId = R.id.slot2_card,
                dotId = R.id.slot2_dot,
                nameId = R.id.slot2_name,
                statusId = R.id.slot2_status,
                statsId = R.id.slot2_stats,
                btnId = R.id.slot2_btn,
                btnPi = broadcastIntent(context, ACTION_SLOT2, 102)
            )

            return views
        }

        private fun bindSlot(
            views: RemoteViews,
            slot: SlotSnapshot,
            cardId: Int,
            dotId: Int,
            nameId: Int,
            statusId: Int,
            statsId: Int,
            btnId: Int,
            btnPi: PendingIntent
        ) {
            views.setTextViewText(nameId, slot.username)

            when (slot.visualState) {
                "online" -> {
                    views.setInt(cardId, "setBackgroundResource", R.drawable.bg_slot_online)
                    views.setImageViewResource(dotId, R.drawable.dot_online)
                    views.setTextViewText(statusId, "ONLINE")
                    views.setTextColor(statusId, 0xFF4ADE80.toInt())
                    views.setTextViewText(statsId, "♥ ${slot.health}/20  🍗 ${slot.food}/20")
                    views.setTextViewText(btnId, "STOP")
                    views.setTextColor(btnId, 0xFFFFFFFF.toInt())
                    views.setInt(btnId, "setBackgroundResource", R.drawable.btn_stop)
                }
                "action" -> {
                    views.setInt(cardId, "setBackgroundResource", R.drawable.bg_slot_action)
                    views.setImageViewResource(dotId, R.drawable.dot_action)
                    views.setTextViewText(statusId, if (slot.reason.isNotBlank()) slot.reason else "ACTION!")
                    views.setTextColor(statusId, 0xFFF87171.toInt())
                    val isActive = slot.rawStatus == "online" || slot.rawStatus == "connecting"
                    views.setTextViewText(
                        statsId,
                        if (isActive) "♥ ${slot.health}/20  🍗 ${slot.food}/20" else "Needs attention"
                    )
                    views.setTextViewText(btnId, if (isActive) "STOP" else "RETRY")
                    views.setTextColor(btnId, 0xFFFFFFFF.toInt())
                    views.setInt(btnId, "setBackgroundResource", R.drawable.btn_stop)
                }
                "loading" -> {
                    views.setInt(cardId, "setBackgroundResource", R.drawable.bg_slot_loading)
                    views.setImageViewResource(dotId, R.drawable.dot_loading)
                    views.setTextViewText(statusId, if (slot.reason.isNotBlank()) slot.reason else "JOINING…")
                    views.setTextColor(statusId, 0xFFFBBF24.toInt())
                    views.setTextViewText(statsId, "Please wait…")
                    views.setTextViewText(btnId, "STOP")
                    views.setTextColor(btnId, 0xFF451A03.toInt())
                    views.setInt(btnId, "setBackgroundResource", R.drawable.btn_loading)
                }
                else -> {
                    views.setInt(cardId, "setBackgroundResource", R.drawable.bg_slot_offline)
                    views.setImageViewResource(dotId, R.drawable.dot_offline)
                    views.setTextViewText(statusId, "OFFLINE")
                    views.setTextColor(statusId, 0xFF94A3B8.toInt())
                    views.setTextViewText(statsId, slot.reason.ifBlank { "Tap START" })
                    views.setTextViewText(btnId, "START")
                    views.setTextColor(btnId, 0xFF052E16.toInt())
                    views.setInt(btnId, "setBackgroundResource", R.drawable.btn_start)
                }
            }

            views.setOnClickPendingIntent(btnId, btnPi)
        }
    }
}
