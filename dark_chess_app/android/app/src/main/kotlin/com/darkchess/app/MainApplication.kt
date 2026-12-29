package com.darkchess.app

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build

class MainApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                "game_turn_alerts",
                "Ходы соперника",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Всплывающее уведомление, когда соперник сделал ход."
                enableVibration(true)
            }
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(channel)
        }
    }
}
