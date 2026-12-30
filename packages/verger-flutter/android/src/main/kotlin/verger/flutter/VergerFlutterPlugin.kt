package verger.flutter

import android.app.Activity
import android.content.Context
import android.os.Handler
import android.os.Looper
import expo.modules.verger.DeviceFacts
import expo.modules.verger.SenseConfig
import expo.modules.verger.SenseEmitter
import expo.modules.verger.VergerSense
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.embedding.engine.plugins.activity.ActivityAware
import io.flutter.embedding.engine.plugins.activity.ActivityPluginBinding
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.lang.ref.WeakReference

/** Only the Flutter boundary, as `VergerModule` is Expo's; sensing stays in [VergerSense]. */
class VergerFlutterPlugin :
  FlutterPlugin, ActivityAware, MethodChannel.MethodCallHandler, EventChannel.StreamHandler {
  private val main = Handler(Looper.getMainLooper())
  private var context: Context? = null
  private var control: MethodChannel? = null
  private var events: EventChannel? = null
  private var sense: VergerSense? = null

  /** Read on the sensor's thread, written on the main one; never keeps the activity alive. */
  @Volatile private var activity = WeakReference<Activity>(null)

  /** Main thread only. */
  private var sink: EventChannel.EventSink? = null

  private val emitter = object : SenseEmitter {
    override fun emit(name: String, body: Map<String, Any?>) {
      // Payloads are built per emission and never changed after, so they may cross threads.
      main.post { sink?.success(mapOf("name" to name, "body" to body)) }
    }
  }

  override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
    context = binding.applicationContext
    control = MethodChannel(binding.binaryMessenger, "verger/control").also { it.setMethodCallHandler(this) }
    events = EventChannel(binding.binaryMessenger, "verger/events").also { it.setStreamHandler(this) }
  }

  override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
    control?.setMethodCallHandler(null)
    events?.setStreamHandler(null)
    sink = null
    sense?.destroy()
    sense = null
    context = null
  }

  override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
    val app = context ?: return result.error("detached", "the engine is gone", null)
    when (call.method) {
      "readCapacity" -> result.success(DeviceFacts.capacity(app))
      "start" -> {
        val config = try {
          SenseConfig.parse(call.arguments as? Map<*, *> ?: emptyMap<Any, Any>())
        } catch (e: IllegalArgumentException) {
          return result.error("config", e.message, null)
        }
        val running = sense ?: VergerSense(app, emitter) { activity.get() }.also { sense = it }
        running.start(config, activity.get())
        result.success(null)
      }
      "stop" -> {
        sense?.stop()
        result.success(null)
      }
      else -> result.notImplemented()
    }
  }

  override fun onListen(arguments: Any?, sink: EventChannel.EventSink) {
    this.sink = sink
  }

  override fun onCancel(arguments: Any?) {
    sink = null
  }

  override fun onAttachedToActivity(binding: ActivityPluginBinding) {
    activity = WeakReference(binding.activity)
  }

  override fun onReattachedToActivityForConfigChanges(binding: ActivityPluginBinding) =
    onAttachedToActivity(binding)

  override fun onDetachedFromActivity() {
    activity = WeakReference(null)
  }

  override fun onDetachedFromActivityForConfigChanges() = onDetachedFromActivity()
}
