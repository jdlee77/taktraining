package org.taktraining.presenter

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowManager
import android.widget.FrameLayout
import android.webkit.GeolocationPermissions
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import java.util.UUID

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private lateinit var bridge: TakBridge

    private var scanCallback: ((String?) -> Unit)? = null
    private val scanner = registerForActivityResult(ScanContract()) { result ->
        scanCallback?.invoke(result.contents)
        scanCallback = null
    }

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val filePicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        fileCallback?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
        fileCallback = null
    }

    private var saveCallback: ((Uri?) -> Unit)? = null
    // One "save as" screen per kind of file, so the file keeps its extension.
    private val savers = listOf("application/zip", KML_MIME_TYPE).associateWith { type ->
        registerForActivityResult(ActivityResultContracts.CreateDocument(type)) { uri ->
            saveCallback?.invoke(uri)
            saveCallback = null
        }
    }

    private var pendingGeolocation: Pair<String, GeolocationPermissions.Callback>? = null
    private val locationPermission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { grants ->
        val granted = grants.values.any { it }
        pendingGeolocation?.let { (origin, callback) -> callback.invoke(origin, granted, false) }
        pendingGeolocation = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // A Run must keep going while the Presenter talks.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        // Android 15 and later always draw the app edge to edge, under the status and
        // navigation bars. Draw the bars over the app's own dark background, and keep the
        // WebView inside them, out of camera cutouts and above the keyboard.
        val background = ContextCompat.getColor(this, R.color.background)
        enableEdgeToEdge(SystemBarStyle.dark(background), SystemBarStyle.dark(background))
        webView = WebView(this)
        val root = FrameLayout(this).apply {
            setBackgroundColor(background)
            addView(webView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }
        setContentView(root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime(),
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        val assets = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true // the Scenario library and Anchor are kept in localStorage
            setGeolocationEnabled(true)
            allowFileAccess = false
            allowContentAccess = true
        }
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) =
                assets.shouldInterceptRequest(request.url)

            // The console is the only page this WebView may show.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                request.url.host != APP_HOST
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
                val fine = Manifest.permission.ACCESS_FINE_LOCATION
                if (ContextCompat.checkSelfPermission(this@MainActivity, fine) == PackageManager.PERMISSION_GRANTED) {
                    callback.invoke(origin, true, false)
                } else {
                    pendingGeolocation = origin to callback
                    locationPermission.launch(arrayOf(fine, Manifest.permission.ACCESS_COARSE_LOCATION))
                }
            }

            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                // The console and the Builder open zips; the Builder's import also takes KML, KMZ and GPX.
                val types = params.acceptTypes.flatMap { it.split(",") }.map { it.trim() }.filter { "/" in it }.distinct()
                filePicker.launch(if (types.size == 1) types[0] else "*/*")
                return true
            }
        }

        bridge = TakBridge(webView, CertStore(this), ::scanQr, ::saveFile, clientUid())
        webView.addJavascriptInterface(bridge, "TakNative")
        // Back closes what's open on the page, then goes back a page (Builder to console);
        // the page refuses while a Run is live, since leaving would stop it.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript("(window.onAppBack&&window.onAppBack())===true") { handled ->
                    if (handled == "true") return@evaluateJavascript
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                    }
                }
            }
        })

        if (savedInstanceState == null) webView.loadUrl("https://$APP_HOST/assets/www/index.html")
        else webView.restoreState(savedInstanceState)
    }

    private fun scanQr(callback: (String?) -> Unit) {
        scanCallback = callback
        scanner.launch(
            ScanOptions()
                .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                .setPrompt("Scan the TAK Server enrollment QR code")
                .setBeepEnabled(false)
                .setOrientationLocked(false),
        )
    }

    /** Ask where to save a file (a WebView can't download), then write it there. */
    private fun saveFile(name: String, bytes: ByteArray, mimeType: String, done: (Result<String>) -> Unit) {
        saveCallback = { uri ->
            done(
                if (uri == null) {
                    Result.failure(Exception("Not saved."))
                } else {
                    runCatching {
                        val out = contentResolver.openOutputStream(uri) ?: error("Couldn't open the file to write.")
                        out.use { it.write(bytes) }
                        displayName(uri) ?: name
                    }
                },
            )
        }
        (savers[mimeType] ?: savers.getValue("application/zip")).launch(name)
    }

    private fun displayName(uri: Uri): String? =
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        }

    /** A stable id for this tablet on the TAK Server. */
    private fun clientUid(): String {
        val prefs = getSharedPreferences("device", MODE_PRIVATE)
        return prefs.getString("uid", null) ?: "taktraining-presenter-${UUID.randomUUID()}".also {
            prefs.edit().putString("uid", it).apply()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onDestroy() {
        bridge.shutdown()
        webView.destroy()
        super.onDestroy()
    }

    companion object {
        private const val APP_HOST = "appassets.androidplatform.net"
        private const val KML_MIME_TYPE = "application/vnd.google-earth.kml+xml"
    }
}
