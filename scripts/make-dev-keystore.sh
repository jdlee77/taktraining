#!/usr/bin/env bash
# Creates a development signing key for the Presenter app (android/dev.keystore and
# android/signing.properties, neither committed). Replace it with your organisation's
# key before distributing the app: tablets refuse to update an app signed by a different key.
set -euo pipefail
cd "$(dirname "$0")/../android"
if [[ -f signing.properties ]]; then echo "android/signing.properties already exists"; exit 0; fi
PASS=$(head -c 18 /dev/urandom | base64 | tr -d '/+=')
keytool -genkeypair -keystore dev.keystore -storetype PKCS12 -alias presenter \
  -keyalg RSA -keysize 3072 -validity 3650 -storepass "$PASS" -keypass "$PASS" \
  -dname "CN=TAK Training Presenter (development)" 2>/dev/null
cat > signing.properties <<PROPS
storeFile=dev.keystore
storePassword=$PASS
keyAlias=presenter
keyPassword=$PASS
PROPS
echo "Created android/dev.keystore and android/signing.properties"
