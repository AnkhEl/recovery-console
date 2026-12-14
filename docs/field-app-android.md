# Field app on Android: emulator and development build

The field app runs as an installable Android app (a development build), not
in Expo Go, because it shares the unit's position in the background. No
Google Play account is needed: the app is installed from an APK file.

## One-time setup

### 1. Turn on what the emulator needs (Windows)

1. Task Manager → Performance → CPU: **Virtualization** must say Enabled. If
   not, turn it on in the PC's BIOS/UEFI settings.
2. Start → "Turn Windows features on or off" → tick **Windows Hypervisor
   Platform** → OK, then restart Windows. (WSL 2 already uses Hyper-V, so the
   emulator must use this rather than its own driver.)

### 2. Install Android Studio (Windows, free)

1. Download from developer.android.com/studio and run the standard setup.
   It downloads the Android SDK and emulator (about 10 GB with one system
   image).
2. More Actions (or the ⋮ menu) → **Virtual Device Manager** → Create device:
   - Phone: **Pixel 8** (any recent Pixel is fine).
   - System image: the newest **x86_64** image marked **Google Play** or
     **Google APIs** (location needs Google Play services).
3. Start the device. In its ⋯ menu → **Location**, search for "Sandton" and
   press **Set location**. The **Routes** tab can play a drive between two
   places, which is how to test moving units.

### 3. Expo account and the first build

1. Create a free account at expo.dev.
2. In Claude Code, from the repository: `! cd apps/field && npx eas-cli login`
3. Then (Claude runs these):
   - `npx eas-cli init` links the app to the Expo account (adds a project ID
     to `app.json`).
   - `npx eas-cli build --profile development --platform android` builds the
     development APK in Expo's cloud (about 10 to 20 minutes on the free
     plan). It ends with a download link.
4. Download the APK on Windows and drag it onto the emulator window to
   install it.

A new build is needed only when native settings or modules change (for
example `app.json` permissions or a new `expo-*` module). Code changes load
straight from your computer.

## Every day

1. Start the database and the incident server as usual (`npm run server` at
   the root; it listens on port 4000).
2. Start the field app's bundler for the emulator:

   ```sh
   cd apps/field && npm run emulator
   ```

   This points the app at `http://10.0.2.2:4000`: the emulator's address for
   the Windows computer, which reaches the server in WSL through mirrored
   networking.

3. Open **Recovery Field** on the emulator. On the first start it asks for
   the development server: enter `http://10.0.2.2:8081`.

## What to check

- Allow location **"All the time"** when asked. The app then shows a
  notification, "Sharing your unit's position", while an incident is open,
  and keeps sharing with the screen locked or another app open. With "Only
  while using the app" it shares while the app is open, and says so.
- Reports go every 2 s, or every 5 s on a battery under 20% without a
  charger (the emulator's ⋯ menu → Battery can simulate this).
- Turn off the emulator's network (⋯ menu → Cellular → Data status: denied,
  or the Wi-Fi quick setting): the app says reports are waiting; turn it back
  on and they are sent with their original device times.
- Closing the incident on the console stops sharing and removes the
  notification.
