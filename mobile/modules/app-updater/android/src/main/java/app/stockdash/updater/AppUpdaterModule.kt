package app.stockdash.updater

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

private const val PREFS = "app-updater"
private const val ERROR = "error"

/**
 * Installs a downloaded APK over this app. From Android 12 an app may update itself without a
 * confirmation once the owner has allowed it to install apps; older versions always ask.
 */
class AppUpdaterModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("AppUpdater")

    Constant("silent") { Build.VERSION.SDK_INT >= Build.VERSION_CODES.S }

    Function("canInstall") { context.packageManager.canRequestPackageInstalls() }

    Function("openInstallSettings") {
      context.startActivity(
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    }

    /** Without this exemption Android may hold back the background alert checks for hours. */
    Function("isBatteryExempt") {
      context.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(context.packageName)
    }

    Function("requestBatteryExemption") {
      context.startActivity(
        Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    }

    /** Why the last install failed, or null. */
    Function("lastError") {
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(ERROR, null)
    }

    /** Hands the APK to Android. On success Android stops this app and replaces it. */
    AsyncFunction("install") { uri: String ->
      val apk = File(requireNotNull(Uri.parse(uri).path))
      val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
      params.setAppPackageName(context.packageName) // refuses any other app's APK
      params.setSize(apk.length())
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
      }
      val installer = context.packageManager.packageInstaller
      val id = installer.createSession(params)
      try {
        installer.openSession(id).use { session ->
          session.openWrite("app.apk", 0, apk.length()).use { out ->
            apk.inputStream().use { it.copyTo(out) }
            session.fsync(out)
          }
          // Android adds the result to this intent, so it has to be mutable.
          val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
          val result = PendingIntent.getBroadcast(context, id, Intent(context, InstallReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or mutable)
          session.commit(result.intentSender)
        }
      } catch (e: Exception) {
        installer.abandonSession(id)
        throw e
      }
    }
  }
}

class InstallReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
    when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
      PackageInstaller.STATUS_SUCCESS -> prefs.remove(ERROR)
      PackageInstaller.STATUS_PENDING_USER_ACTION -> {
        prefs.putString(ERROR, "안드로이드가 설치 확인을 요구했습니다")
        @Suppress("DEPRECATION")
        val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
        // Android shows it only while the app is on screen.
        confirm?.let { context.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
      }
      else -> prefs.putString(ERROR, intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "알 수 없는 오류")
    }
    prefs.apply()
  }
}
