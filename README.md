# Game Builder (free Android APK + AAB with AdMob)

Turn a game made in Google AI Studio into an Android app with AdMob ads. No Android Studio, no PC setup: GitHub builds it for free.

## Files for you (folder `prompts`)
- `1_AI_Studio_Prompt_Color_Sort.txt`: copy and paste into Google AI Studio (Build) to make the Color Sort game.
- `File_For_Claude_-_Game_Maker_Helper.md`: attach to Claude (claude.ai) to make ANY other game prompt and to get help with every step and problem.

## Steps
1. **Use this template** > Create a new repository (Private).
2. Upload the ZIP from AI Studio (Code > Export > Download as .zip) into the `game` folder. No need to extract it.
3. Edit `app.json`: app name, package id (`com.yourname.gamename`, never change it later), version.
4. Edit `admob.json`: your AdMob **App ID**, **Banner ID**, **Rewarded ID** (Interstitial optional). `"testAds": true` shows only test ads (emulator testing); set it to `false` for real ads.
5. Optional: upload your own `icon.png` (1024x1024).
6. Actions > **Build App** > Run workflow. After about 10 minutes download:
   - `app-release-apk` for your phone
   - `app-release-aab` for Google Play
   - `signing-key-backup` (first build only): save it in Google Drive. Keep this repository **Private**.

## Update the app
Change the game files, increase `versionCode` in `app.json` (1 > 2 > 3...), run **Build App** again.

## Ads go live
For real players set `"testAds": false` and build a new version. Real ads show even without Google Play; after the app is on Google Play and linked in AdMob, the fill rate is much higher.
Never click your own real ads.
