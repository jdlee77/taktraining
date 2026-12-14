// Writes THIRD-PARTY-NOTICES.txt: the license of every package a build ships, as their
// licenses ask. The JavaScript packages come from esbuild's metafile (what was really
// bundled); the Android app's libraries are listed below.
import { existsSync, readdirSync, readFileSync } from "node:fs";

/** Packages whose files are shipped without passing through the bundler. */
const ALSO_SHIPPED = {
  // src/builder/symbols.json is generated from its 2525C tables (scripts/gen-symbols.mjs).
  "mil-std-2525": "The Builder's symbol catalogue is generated from this package's tables.",
  // leaflet.css and its marker images are copied next to the Builder.
  leaflet: "",
};

/** The npm packages an esbuild metafile's inputs come from. */
export function bundledPackages(metafile) {
  const names = new Set();
  for (const input of Object.keys(metafile.inputs)) {
    if (!input.includes("node_modules/")) continue;
    const parts = input.split("node_modules/").pop().split("/");
    names.add(parts[0].startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0]);
  }
  return names;
}

function npmSection(name, why) {
  const dir = `node_modules/${name}`;
  const pkg = JSON.parse(readFileSync(`${dir}/package.json`, "utf8"));
  const files = readdirSync(dir).filter((f) => /^(licen[cs]e|notice|copying)/i.test(f)).sort();
  let texts = files.map((f) => readFileSync(`${dir}/${f}`, "utf8").trim());
  if (!texts.length) {
    // Some packages declare MIT but ship no license file: say so, and give the MIT text.
    if (pkg.license !== "MIT") throw new Error(`${name} has no license file: add its license text to scripts/notices.mjs by hand.`);
    const author = typeof pkg.author === "string" ? pkg.author : pkg.author?.name;
    texts = [`This package ships no license file; its package.json declares the MIT License${author ? ` (author: ${author})` : ""}. The MIT License:\n\n${MIT_TEXT}`];
  }
  const home = pkg.homepage ?? (typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url) ?? "";
  return [
    `${pkg.name} ${pkg.version} (${pkg.license ?? "see below"})`,
    home ? home.replace(/^git\+/, "").replace(/\.git$/, "") : "",
    why ?? "",
    "",
    ...texts,
  ].filter((line, i) => i > 2 || line).join("\n");
}

/** The Android app's own libraries (gradle :app:dependencies, releaseRuntimeClasspath). */
const ANDROID_APACHE = [
  ["AndroidX (activity, annotation, appcompat, arch core, collection, concurrent, core, cursoradapter, customview, drawerlayout, emoji2, fragment, interpolator, lifecycle, loader, profileinstaller, resourceinspection, savedstate, startup, tracing, vectordrawable, versionedparcelable, viewpager, webkit)", "Copyright The Android Open Source Project", "https://developer.android.com/jetpack/androidx"],
  ["Kotlin standard library, kotlinx.coroutines and JetBrains annotations", "Copyright JetBrains s.r.o. and Kotlin Programming Language contributors", "https://kotlinlang.org"],
  ["Guava listenablefuture", "Copyright The Guava Authors", "https://github.com/google/guava"],
  ["ZXing core", "Copyright ZXing authors", "https://github.com/zxing/zxing"],
  ["ZXing Android Embedded", "Copyright JourneyApps", "https://github.com/journeyapps/zxing-android-embedded"],
  ["JSpecify annotations", "Copyright The JSpecify Authors", "https://jspecify.dev"],
];

const BOUNCY_CASTLE = `Bouncy Castle (bcprov, bcpkix, bcutil), https://www.bouncycastle.org

Copyright (c) 2000-2023 The Legion of the Bouncy Castle Inc. (https://www.bouncycastle.org)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software
and associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense,
and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.`;

const RULE = "=".repeat(78);

const MIT_TEXT = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

/**
 * The notices for a build: `metafiles` from its esbuild runs, `extra` package names
 * shipped some other way, and `android` for the APK's own libraries.
 */
export function thirdPartyNotices(metafiles, { extra = Object.keys(ALSO_SHIPPED), android = false } = {}) {
  const names = new Set(extra);
  for (const m of metafiles) for (const n of bundledPackages(m)) names.add(n);
  const sections = [...names].sort().map((n) => npmSection(n, ALSO_SHIPPED[n]));
  if (android) {
    sections.push(
      `The Android app's libraries, under the Apache License 2.0 (its text is in the\n@anthropic-ai/sdk section above):\n\n${ANDROID_APACHE.map(([what, who, url]) => `- ${what}\n  ${who}\n  ${url}`).join("\n")}`,
      BOUNCY_CASTLE,
    );
    if (!names.has("@anthropic-ai/sdk") || !existsSync("node_modules/@anthropic-ai/sdk/LICENSE")) {
      throw new Error("The Android section relies on the Apache 2.0 text from @anthropic-ai/sdk's LICENSE.");
    }
  }
  return [
    "TAK Training: third-party notices",
    "",
    "TAK Training itself is MIT licensed (see LICENSE in its repository). It ships",
    "the following open-source software, under the licenses below.",
    "",
    ...sections.flatMap((s) => [RULE, s, ""]),
  ].join("\n");
}

export const NOTICES_FILE = "THIRD-PARTY-NOTICES.txt";
