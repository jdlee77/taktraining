# The Presenter app is a standalone Android app, not an ATAK plugin

Presenters run Scenarios from a tablet, so the Presenter app is a standalone Android app (.apk). It holds the platform's own certificate (obtained by scanning a TAK Server enrollment QR code), connects to the TAK Server itself, and shows the console on the tablet. It wraps the same TypeScript engine the command-line tool uses, inside a WebView, with a thin native layer for what a browser can't do: TLS connections with a client certificate, enrollment and QR scanning.

## Considered Options

- **ATAK plugin**: we have the plugin SDK, and the Presenter would see Runs on ATAK's own map. Rejected because it ties the console to one TAK Client and ATAK version, plugin builds must match the installed ATAK, and the engine would have to be rewritten in Java.
- **Node server plus a browser console**: still useful on a laptop or in the cloud, but a demo then needs a laptop next to the tablet.

## Consequences

The engine must stay free of Node-only APIs so it runs in both Node and the WebView. Everything platform-specific goes behind a small transport interface (send CoT, make TAK Server API requests).
