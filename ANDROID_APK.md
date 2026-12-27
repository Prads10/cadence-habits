# Building the Cadence Android APK

Cadence now runs **100% standalone inside Android** (no Python server or PC required!). All habits, phrase logs, analytics, correlations, file imports (GPX/TCX/Apple Health XML/CSV/JSON), and sync history persist directly on your phone.

Because Java, Gradle, Node.js, and the Android SDK are not installed locally on this PC, the easiest zero-setup way to generate your `.apk` is via the included **GitHub Actions cloud builder** (or **PWABuilder**).

---

## Option A — Download a Real `.apk` via GitHub Actions (~3 minutes, free)

1. Create a new repository on GitHub (e.g. `cadence-habits`).
2. Push this entire `cadence` folder to `main`:
   ```powershell
   cd C:\Users\prade\.gemini\antigravity\scratch\cadence
   git init
   git add .
   git commit -m "Initial Cadence app with offline Android APK workflow"
   git branch -M main
   git remote add origin https://github.com/<YOUR_USERNAME>/cadence-habits.git
   git push -u origin main
   ```
3. Open your GitHub repo → **Actions** tab → click the **Build Android APK** workflow run.
4. Wait ~2–3 minutes for it to finish green.
5. Scroll to **Artifacts** → download **`cadence-android-apk`** → unzip to get **`cadence-debug.apk`**.
6. Send `cadence-debug.apk` to your Android phone and tap it to install (allow "Install unknown apps" for your browser/Files app when prompted).

---

## Option B — Zero-Setup via PWABuilder (if hosted on GitHub Pages / Netlify)

1. Host the `static/` folder on GitHub Pages, Netlify Drop (drag & drop the `static/` folder at https://app.netlify.com/drop), or Cloudflare Pages.
2. Paste the generated `https://...` URL into **https://www.pwabuilder.com**.
3. Click **Package for Stores → Android → Generate Package** to download a signed `.apk` / `.aab`.

---

## Option C — Local Build (only if you install Node 20+, JDK 17, and Android Studio)

```powershell
cd C:\Users\prade\.gemini\antigravity\scratch\cadence
npm install
npx cap add android
npx cap sync android
cd android
.\gradlew.bat assembleDebug
```

Output: `android\app\build\outputs\apk\debug\app-debug.apk`.
