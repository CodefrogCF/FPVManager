package com.codefrog.fpvmanager

import io.flutter.embedding.android.FlutterActivity
import android.app.Activity
import android.content.Intent
import android.os.StatFs
import android.os.Build
import android.os.Debug
import android.os.PowerManager
import android.app.ActivityManager
import android.content.Context
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.WindowManager
import android.provider.Settings

class MainActivity : FlutterActivity() {
    private var roadNavigation: RoadNavigationHandler? = null
    private var navigationInput: NavigationInputHandler? = null
    override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean =
        if (navigationInput?.motion(event) == true) true else super.dispatchGenericMotionEvent(event)
    override fun dispatchKeyEvent(event: KeyEvent): Boolean =
        if (navigationInput?.key(event) == true) true else super.dispatchKeyEvent(event)
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        navigationInput?.focusChanged(hasFocus)
    }
    private var benchmarkScreenFlagOwned = false
    private fun setBenchmarkScreenOn(enabled: Boolean): Boolean {
        val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        if (enabled) {
            if ((window.attributes.flags and flag) == 0) {
                window.addFlags(flag)
                benchmarkScreenFlagOwned = true
            }
        } else if (benchmarkScreenFlagOwned) {
            window.clearFlags(flag)
            benchmarkScreenFlagOwned = false
        }
        return true
    }

    override fun onPause() {
        setBenchmarkScreenOn(false)
        roadNavigation?.pause()
        navigationInput?.pause()
        super.onPause()
    }
    private var pendingExport: MethodChannel.Result? = null
    private var exportBytes: ByteArray? = null
    private val exportRequest = 58031

    // Developer-only on-demand sampling. No elevated access, identifiers or polling service.
    private fun readFrequency(path: String): Long? = try {
        File(path).readText().trim().toLongOrNull()?.takeIf { it > 0 }
    } catch (_: Exception) { null }

    private val resourceSampling = AtomicBoolean(false)
    private fun deviceResources(refresh: Double, screen: Map<String, Any?>): Map<String, Any?> {
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        val memory = ActivityManager.MemoryInfo()
        (getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(memory)
        val cpu = (0 until minOf(Runtime.getRuntime().availableProcessors(), 32)).map { core ->
            readFrequency("/sys/devices/system/cpu/cpu$core/cpufreq/scaling_cur_freq")
        }
        // Only use paths with known Hz units; unsupported/denied is null.
        val gpu = readFrequency("/sys/class/kgsl/kgsl-3d0/gpuclk")
        return mapOf(
            "thermalStatus" to if (Build.VERSION.SDK_INT >= 29) power.currentThermalStatus else null,
            "processPssKiB" to Debug.getPss(),
            "systemAvailableBytes" to memory.availMem,
            "systemTotalBytes" to memory.totalMem,
            "systemLowMemory" to memory.lowMemory,
            "displayRefreshHz" to refresh.takeIf { it.isFinite() && it > 0 },
            "cpuReadableCores" to cpu.count { it != null },
            "cpuMinKHz" to cpu.filterNotNull().minOrNull(),
            "cpuMaxKHz" to cpu.filterNotNull().maxOrNull(),
            "gpuHz" to gpu,
            "interactive" to power.isInteractive,
            "powerSaveMode" to power.isPowerSaveMode,
            "screenBrightnessSetting" to try {
                Settings.System.getInt(contentResolver, Settings.System.SCREEN_BRIGHTNESS)
            } catch (_: Exception) { null },
            "screenBrightnessMode" to try {
                Settings.System.getInt(contentResolver, Settings.System.SCREEN_BRIGHTNESS_MODE)
            } catch (_: Exception) { null }
        ) + screen
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        roadNavigation?.dispose()
        roadNavigation = RoadNavigationHandler(this, flutterEngine.dartExecutor.binaryMessenger)
        navigationInput?.dispose()
        navigationInput = NavigationInputHandler(this,flutterEngine.dartExecutor.binaryMessenger)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger,
            "com.codefrog.fpvmanager/device_resources").setMethodCallHandler { call, result ->
            if (call.method == "keepScreenOn") {
                val enabled = call.arguments as? Boolean
                if (enabled == null) result.error("invalid", "Expected boolean", null)
                else result.success(setBenchmarkScreenOn(enabled))
            } else if (call.method == "memoryHeadroom") {
                // Lightweight production recovery probe; no PSS, sysfs or
                // developer sampling, and no background service.
                val snapshot = try {
                    val memory = ActivityManager.MemoryInfo()
                    (getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(memory)
                    mapOf("availableBytes" to memory.availMem, "totalBytes" to memory.totalMem,
                        "thresholdBytes" to memory.threshold, "lowMemory" to memory.lowMemory)
                } catch (_: Exception) { null }
                result.success(snapshot)
            } else if (call.method != "sample") result.notImplemented()
            else if (!resourceSampling.compareAndSet(false, true)) result.success(null)
            else {
                @Suppress("DEPRECATION")
                val display = windowManager.defaultDisplay
                val refresh = display.refreshRate.toDouble()
                val screen = mapOf(
                    "displayState" to display.state,
                    "windowBrightness" to window.attributes.screenBrightness.toDouble().takeIf { it >= 0 },
                    "keepScreenOn" to ((window.attributes.flags and WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0)
                )
                Thread {
                    val snapshot = try { deviceResources(refresh, screen) } catch (_: Exception) { null }
                    resourceSampling.set(false)
                    runOnUiThread { result.success(snapshot) }
                }.start()
            }
        }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger,
            "com.codefrog.fpvmanager/offline_storage").setMethodCallHandler { call, result ->
            if (call.method == "availableBytes") {
                result.success(StatFs(filesDir.absolutePath).availableBytes)
            } else {
                result.notImplemented()
            }
        }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger,
            "com.codefrog.fpvmanager/route_files").setMethodCallHandler { call, result ->
            if (call.method != "saveRoute" && call.method != "saveBackup" && call.method != "saveOfflinePlan" && call.method != "saveActivityProfile" && call.method != "saveSceneryPackage" && call.method != "savePerformance") {
                result.notImplemented()
                return@setMethodCallHandler
            }
            if (pendingExport != null) {
                result.error("busy", "A file export is already open", null)
                return@setMethodCallHandler
            }
            val bytes = call.argument<ByteArray>("bytes")
            val name = call.argument<String>("name")
            val mime = call.argument<String>("mimeType")
            val backup = call.method == "saveBackup"
            val offlinePlan = call.method == "saveOfflinePlan"
            val profile = call.method == "saveActivityProfile"
            val scenery = call.method == "saveSceneryPackage"
            val performance = call.method == "savePerformance"
            // Keep the performance limit in sync with DeveloperPerformanceRecording.maxExportBytes.
            val allowedSize = when {
                profile -> 128 * 1024
                backup || scenery -> 64 * 1024 * 1024
                performance -> 32 * 1024 * 1024
                else -> 4 * 1024 * 1024
            }
            if (bytes == null || bytes.isEmpty() || bytes.size > allowedSize || name == null ||
                name.length > 130 || name.contains('/') || name.contains('\\') ||
                (if (profile) mime != "application/json" || !name.endsWith(".fpvprofile")
                 else if (offlinePlan) mime != "application/json" || !name.endsWith(".fpvofflineplan")
                 else if (scenery) mime != "application/octet-stream" || !name.endsWith(".fpvscenery")
                 else if (performance) !name.startsWith("fpv-performance-") || !((mime == "application/json" && name.endsWith(".json")) || (mime == "text/csv" && name.endsWith(".csv")) || (mime == "application/gzip" && name.endsWith(".json.gz")))
                 else if (backup) mime != "application/octet-stream" || !name.endsWith(".fpvbackup")
                 else mime !in listOf("application/geo+json", "application/gpx+xml"))) {
                result.error("invalid", "Invalid export file", null)
                return@setMethodCallHandler
            }
            pendingExport = result
            exportBytes = bytes
            try {
                val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = mime
                    putExtra(Intent.EXTRA_TITLE, name)
                }
                startActivityForResult(intent, exportRequest)
            } catch (error: Exception) {
                pendingExport = null
                exportBytes = null
                result.error("save_failed", "Unable to open file destination", null)
            }
        }
    }

    @Deprecated("Android activity result callback required by FlutterActivity")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != exportRequest) return
        val result = pendingExport ?: return
        val bytes = exportBytes
        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || uri == null || bytes == null) {
            pendingExport = null
            exportBytes = null
            result.success(false)
            return
        }
        Thread {
            try {
                val stream = contentResolver.openOutputStream(uri, "w")
                    ?: throw IllegalStateException("No file destination")
                stream.use { it.write(bytes) }
                runOnUiThread {
                    if (pendingExport === result) {
                        pendingExport = null
                        exportBytes = null
                        result.success(true)
                    }
                }
            } catch (error: Exception) {
                runOnUiThread {
                    if (pendingExport === result) {
                        pendingExport = null
                        exportBytes = null
                        result.error("save_failed", "Unable to write export file", null)
                    }
                }
            }
        }.start()
    }

    override fun onDestroy() {
        setBenchmarkScreenOn(false)
        roadNavigation?.dispose()
        roadNavigation = null
        navigationInput?.dispose()
        navigationInput = null
        pendingExport?.error("cancelled", "File export interrupted", null)
        pendingExport = null
        exportBytes = null
        super.onDestroy()
    }
}
