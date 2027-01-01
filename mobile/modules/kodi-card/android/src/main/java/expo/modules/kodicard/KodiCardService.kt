package expo.modules.kodicard

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.VolumeProvider
import android.media.session.PlaybackState
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

// Keeps a media card for what Kodi plays: lock screen, notification shade, headset and watch buttons.
// Polls Kodi itself, because the app's JavaScript stops when the phone locks.
class KodiCardService : Service() {
  companion object {
    private const val CHANNEL = "kodi_card"
    private const val NOTE_ID = 4711
    private const val POLL_MS = 2000L

    @Volatile private var running = false
    @Volatile private var config = ""
    // A card swiped away stays away for that video.
    @Volatile private var dismissedFile: String? = null

    fun start(ctx: Context, base: String, auth: String, file: String, labels: Map<String, String>) {
      if (file.isNotEmpty() && file == dismissedFile) return
      val key = "$base|$auth|$labels"
      if (running && key == config) return
      config = key
      val i = Intent(ctx, KodiCardService::class.java)
        .putExtra("base", base).putExtra("auth", auth)
        .putExtra("labels", HashMap(labels))
      if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
    }
  }

  private val worker = Executors.newSingleThreadScheduledExecutor()
  private lateinit var session: MediaSession
  private var base = ""
  private var auth = ""
  private var labels: Map<String, String> = emptyMap()
  private var playerId = -1
  private var file = ""
  private var title = ""
  private var artSrc = ""
  private var art: Bitmap? = null
  private var playing = false
  private var misses = 0
  // Playback on another device: Android then sends headset, watch and volume keys here, and names no phone output.
  private val volume = object : VolumeProvider(VOLUME_CONTROL_ABSOLUTE, 100, 0) {
    override fun onSetVolumeTo(v: Int) = setVolume(v.coerceIn(0, 100))
    override fun onAdjustVolume(direction: Int) { if (direction != 0) setVolume((currentVolume + direction * 5).coerceIn(0, 100)) }
  }

  private fun setVolume(v: Int) {
    volume.currentVolume = v
    worker.execute { try { rpc("Application.SetVolume", JSONObject().put("volume", v)) } catch (_: Exception) {} }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    running = true
    if (Build.VERSION.SDK_INT >= 26) {
      val ch = NotificationChannel(CHANNEL, "Kodi", NotificationManager.IMPORTANCE_LOW)
      ch.setShowBadge(false)
      getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
    }
    session = MediaSession(this, "ShareKodi")
    session.setCallback(object : MediaSession.Callback() {
      override fun onPlay() = command("Player.PlayPause", JSONObject().put("play", true))
      override fun onPause() = command("Player.PlayPause", JSONObject().put("play", false))
      override fun onStop() = command("Player.Stop", JSONObject())
      override fun onRewind() = command("Player.Seek", JSONObject().put("value", JSONObject().put("seconds", -30)))
      override fun onFastForward() = command("Player.Seek", JSONObject().put("value", JSONObject().put("seconds", 30)))
      // Android 13+ builds the card from the session: -30 / +30 are custom actions there.
      override fun onCustomAction(action: String, extras: android.os.Bundle?) {
        if (action == "back") onRewind() else if (action == "fwd") onFastForward()
      }
      override fun onSeekTo(pos: Long) {
        val s = (pos / 1000).coerceAtLeast(0)
        val time = JSONObject().put("hours", s / 3600).put("minutes", s % 3600 / 60).put("seconds", s % 60).put("milliseconds", 0)
        command("Player.Seek", JSONObject().put("value", JSONObject().put("time", time)))
      }
    })
    session.setPlaybackToRemote(volume)
    session.isActive = true
    worker.scheduleWithFixedDelay({ poll() }, 0, POLL_MS, TimeUnit.MILLISECONDS)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      "dismiss" -> { dismissedFile = file; stopSelf(); return START_NOT_STICKY }
      "play" -> session.controller.transportControls.run { if (playing) pause() else play() }
      "back" -> session.controller.transportControls.rewind()
      "fwd" -> session.controller.transportControls.fastForward()
      else -> {
        base = intent?.getStringExtra("base") ?: base
        auth = intent?.getStringExtra("auth") ?: auth
        @Suppress("UNCHECKED_CAST", "DEPRECATION")
        (intent?.getSerializableExtra("labels") as? HashMap<String, String>)?.let { labels = it }
      }
    }
    // Every start must show the notification within seconds, even before Kodi answers.
    val note = build()
    if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE_ID, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
    else startForeground(NOTE_ID, note)
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    running = false
    worker.shutdownNow()
    session.release()
    super.onDestroy()
  }

  private fun command(method: String, params: JSONObject) {
    worker.execute {
      if (playerId < 0) return@execute
      try { rpc(method, params.put("playerid", playerId)); poll() } catch (_: Exception) {}
    }
  }

  private fun poll() {
    try {
      val players = rpc("Player.GetActivePlayers", JSONObject()) as? JSONArray
      val p = (0 until (players?.length() ?: 0)).map { players!!.getJSONObject(it) }
        .let { list -> list.firstOrNull { it.optString("type") == "video" } ?: list.firstOrNull() }
      if (p == null) { if (++misses >= 3) stopSelf(); return }
      misses = 0
      playerId = p.getInt("playerid")
      val item = (rpc("Player.GetItem", JSONObject().put("playerid", playerId)
        .put("properties", JSONArray(listOf("title", "file", "art", "thumbnail")))) as JSONObject).optJSONObject("item") ?: JSONObject()
      val props = rpc("Player.GetProperties", JSONObject().put("playerid", playerId)
        .put("properties", JSONArray(listOf("time", "totaltime", "speed")))) as JSONObject
      file = item.optString("file")
      if (file.isNotEmpty() && file == dismissedFile) { stopSelf(); return }
      val name = item.optString("title").ifEmpty { item.optString("label") }.ifEmpty { "Kodi" }
      val a = item.optJSONObject("art")
      val src = listOf("poster", "thumb", "fanart").map { a?.optString(it).orEmpty() }.firstOrNull { it.isNotEmpty() }
        ?: item.optString("thumbnail")
      if (src != artSrc) { artSrc = src; art = if (src.isEmpty() || src.startsWith("image://Default", true)) null else picture(src) }
      val total = millis(props.optJSONObject("totaltime"))
      title = name
      session.setMetadata(MediaMetadata.Builder()
        .putString(MediaMetadata.METADATA_KEY_TITLE, title)
        .putString(MediaMetadata.METADATA_KEY_ARTIST, labels["where"] ?: "Kodi")
        .putLong(MediaMetadata.METADATA_KEY_DURATION, total)
        .putBitmap(MediaMetadata.METADATA_KEY_ART, art)
        .build())
      playing = props.optInt("speed") != 0
      (rpc("Application.GetProperties", JSONObject().put("properties", JSONArray(listOf("volume")))) as? JSONObject)
        ?.optInt("volume", -1)?.takeIf { it >= 0 }?.let { volume.currentVolume = it }
      session.setPlaybackState(PlaybackState.Builder()
        .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
          PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_REWIND or PlaybackState.ACTION_FAST_FORWARD or PlaybackState.ACTION_STOP)
        .addCustomAction(PlaybackState.CustomAction.Builder("back", labels["back"] ?: "-30", android.R.drawable.ic_media_rew).build())
        .addCustomAction(PlaybackState.CustomAction.Builder("fwd", labels["fwd"] ?: "+30", android.R.drawable.ic_media_ff).build())
        .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED,
          millis(props.optJSONObject("time")), if (playing) 1f else 0f, SystemClock.elapsedRealtime())
        .build())
      getSystemService(NotificationManager::class.java).notify(NOTE_ID, build())
    } catch (_: Exception) {
      // Kodi out of reach (phone left the network, Kodi closed): give up after a while.
      if (++misses >= 5) stopSelf()
    }
  }

  private fun millis(t: JSONObject?): Long =
    if (t == null) 0 else ((t.optLong("hours") * 3600 + t.optLong("minutes") * 60 + t.optLong("seconds")) * 1000 + t.optLong("milliseconds"))

  private fun open(path: String): HttpURLConnection {
    val c = URL(base + path).openConnection() as HttpURLConnection
    c.connectTimeout = 4000
    c.readTimeout = 4000
    if (auth.isNotEmpty()) c.setRequestProperty("Authorization", auth)
    return c
  }

  private fun rpc(method: String, params: JSONObject): Any? {
    val c = open("/jsonrpc")
    try {
      c.requestMethod = "POST"
      c.doOutput = true
      c.setRequestProperty("Content-Type", "application/json")
      val body = JSONObject().put("jsonrpc", "2.0").put("id", 1).put("method", method).put("params", params)
      c.outputStream.use { it.write(body.toString().toByteArray()) }
      val res = JSONObject(c.inputStream.bufferedReader().use { it.readText() })
      if (res.has("error")) throw IllegalStateException(res.getJSONObject("error").optString("message"))
      return res.opt("result")
    } finally { c.disconnect() }
  }

  // Kodi serves artwork through /image/<the image:// path, URL-encoded>, behind the same password.
  private fun picture(src: String): Bitmap? = try {
    val c = open("/image/" + URLEncoder.encode(src, "UTF-8").replace("+", "%20"))
    try {
      val bmp = c.inputStream.use { BitmapFactory.decodeStream(it) }
      bmp?.let { b -> val s = 512f / maxOf(b.width, b.height); if (s < 1) Bitmap.createScaledBitmap(b, (b.width * s).toInt(), (b.height * s).toInt(), true) else b }
    } finally { c.disconnect() }
  } catch (_: Exception) { null }

  private fun intent(action: String) = PendingIntent.getService(this, action.hashCode(),
    Intent(this, KodiCardService::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

  private fun build(): Notification {
    val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(this)
    @Suppress("DEPRECATION")
    fun action(icon: Int, label: String, act: String) = Notification.Action.Builder(icon, label, intent(act)).build()
    val launch = packageManager.getLaunchIntentForPackage(packageName)
      ?.let { PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE) }
    return b.setSmallIcon(android.R.drawable.ic_media_play)
      .setContentTitle(title.ifEmpty { "Kodi" })
      .setContentText(labels["where"] ?: "Kodi")
      .setLargeIcon(art)
      .setContentIntent(launch)
      .setDeleteIntent(intent("dismiss"))
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .addAction(action(android.R.drawable.ic_media_rew, labels["back"] ?: "-30", "back"))
      .addAction(if (playing) action(android.R.drawable.ic_media_pause, labels["pause"] ?: "Pause", "play")
        else action(android.R.drawable.ic_media_play, labels["play"] ?: "Play", "play"))
      .addAction(action(android.R.drawable.ic_media_ff, labels["fwd"] ?: "+30", "fwd"))
      .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2))
      .build()
  }
}
