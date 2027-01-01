package com.craftbot.widget

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : Activity() {

    private lateinit var statusView: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val pad = (18 * resources.displayMetrics.density).toInt()
        val scroll = ScrollView(this).apply { setBackgroundColor(Color.parseColor("#0E0F13")) }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad * 2, pad, pad)
        }

        val title = TextView(this).apply {
            text = "CraftBot Dual Deck Widget"
            textSize = 20f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
        }
        val subtitle = TextView(this).apply {
            text = "Ultra-lightweight native widget (no WebView). Updates only on tap for 15 seconds, then pauses at 0% background battery."
            textSize = 13f
            setTextColor(Color.parseColor("#94A3B8"))
            setPadding(0, 10, 0, 24)
        }

        val legend = TextView(this).apply {
            text = "Colors:\n• Green = Online\n• Red = Action needed (Low HP/Food/Error)\n• Yellow = Loading / Joining\n• Grey = Offline"
            textSize = 13f
            setTextColor(Color.parseColor("#CBD5E1"))
            setBackgroundColor(Color.parseColor("#161922"))
            setPadding(pad, pad / 2, pad, pad / 2)
        }

        statusView = TextView(this).apply {
            textSize = 13f
            setTextColor(Color.parseColor("#67E8F9"))
            setPadding(0, 20, 0, 12)
        }

        val btnGrant = makeButton("1. Allow Termux RUN_COMMAND", "#22C55E", "#052E16") {
            ActivityCompat.requestPermissions(
                this,
                arrayOf("com.termux.permission.RUN_COMMAND"),
                1001
            )
            updatePermissionStatus()
        }

        val btnSync = makeButton("2. Sync Widget Now (15s Live)", "#0EA5E9", "#082F49") {
            val svc = Intent(this, WidgetBurstService::class.java).apply {
                action = WidgetBurstService.MODE_REFRESH
            }
            ContextCompat.startForegroundService(this, svc)
        }

        val btnUi = makeButton("3. Open Web Dashboard (127.0.0.1:3001)", "#334155", "#FFFFFF") {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(CraftBotWidgetProvider.DASHBOARD_URL)))
        }

        val notes = TextView(this).apply {
            text = "\nRedmi Note 8 / Android 10 (MIUI) Checklist:\n" +
                "1. Add widget: long-press Home → Widgets → CraftBot Dual Deck.\n" +
                "2. In Termux, run:\n" +
                "   mkdir -p ~/.termux && echo 'allow-external-apps=true' >> ~/.termux/termux.properties && termux-reload-settings\n" +
                "3. App Info for Termux + CraftBot Widget:\n" +
                "   • Autostart: ON\n" +
                "   • Battery saver: No restrictions\n" +
                "4. If MIUI hides the RUN_COMMAND popup, run via PC ADB once:\n" +
                "   adb shell pm grant com.craftbot.widget com.termux.permission.RUN_COMMAND"
            textSize = 12f
            setTextColor(Color.parseColor("#94A3B8"))
            setPadding(0, 18, 0, 0)
        }

        root.addView(title)
        root.addView(subtitle)
        root.addView(legend)
        root.addView(statusView)
        root.addView(btnGrant)
        root.addView(btnSync)
        root.addView(btnUi)
        root.addView(notes)
        scroll.addView(root)
        setContentView(scroll)

        updatePermissionStatus()
    }

    override fun onResume() {
        super.onResume()
        updatePermissionStatus()
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        updatePermissionStatus()
    }

    private fun updatePermissionStatus() {
        val granted = ContextCompat.checkSelfPermission(
            this,
            "com.termux.permission.RUN_COMMAND"
        ) == PackageManager.PERMISSION_GRANTED
        statusView.text = if (granted) {
            "Termux RUN_COMMAND: GRANTED ✓ (START can wake Termux directly)"
        } else {
            "Termux RUN_COMMAND: NOT GRANTED (STOP & live sync still work when daemon is running)"
        }
    }

    private fun makeButton(label: String, bgHex: String, fgHex: String, onClick: () -> Unit): Button {
        val lp = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { topMargin = 16 }
        return Button(this).apply {
            text = label
            isAllCaps = false
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor(bgHex))
            setTextColor(Color.parseColor(fgHex))
            layoutParams = lp
            setOnClickListener { onClick() }
        }
    }
}
