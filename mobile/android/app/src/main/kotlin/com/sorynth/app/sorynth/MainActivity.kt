package com.sorynth.app.sorynth

import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine

class MainActivity : FlutterActivity() {
    private var bleMeshPlugin: BleMeshPeripheralPlugin? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        bleMeshPlugin = BleMeshPeripheralPlugin(
            context = applicationContext,
            messenger = flutterEngine.dartExecutor.binaryMessenger
        )
    }

    override fun onDestroy() {
        bleMeshPlugin?.detachUi()
        bleMeshPlugin = null
        super.onDestroy()
    }
}
