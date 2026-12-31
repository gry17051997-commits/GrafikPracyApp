# Range visual fixture (synthetic only)
This is a test app, never an app entrypoint or deployment. `prepare.cjs` copies only the exact current range renderer and pure dependencies from the checkout into a new disposable subdirectory of `GrafikPracy_Final`; it uses the already installed locked dependencies. Fixture API rejects unexpected paths and supplies synthetic account, schedule and availability documents only. No official API configuration is copied. `check.py` runs actual Chromium at 320/360 device CSS pixels, DPR3, blocks all non-loopback HTTP traffic, asserts stable adaptive chunks, complete ordered dates, global page numbering and repeated week/range headings, each raw/output cap, captures actual rendered page JPEG with SHA256/dimensions, and reports output budget. **Web screenshots are not Android view-shot/SAF or actual APK proof.**

Run from the checkout app after `npm ci --ignore-scripts`:
```
node scripts/schedule-range-visual-fixture/prepare.cjs "$PWD/range-visual-fixture-disposable"
cd range-visual-fixture-disposable
CI=1 EXPO_NO_TELEMETRY=1 ./node_modules/.bin/expo export --platform web --output-dir dist
python check.py
```
Install Python Playwright/Pillow in the isolated runner image and use an already installed Chromium or Google Chrome. The evidence manifest records actual browser dimensions, per-page JPEG bytes and hashes, dates, weeks and projected output height. Native Android export requires separate actual emulator verification; platform explicitly disables JPG save on WWW. No real user data, account, endpoint, credentials or production file picker is involved.

Native CI separately builds a disposable debug APK `com.example.gprangefixture` (bundled JS; no production app install) using pinned emulator action/API35. Real RN `captureRef` is untouched. The test-local save adapter rechecks `authorize` and `authorizeFresh` before copying the real view-shot temp file to fixture-private storage; no real SAF picker or user's files. The emulator script uses 320/360dp at DPR3, checks actual 1440px JPG dimensions/bytes/hash, requires confirmed complete file count, and uses OCR for all expected calendar dates across captured pages. Actual screenshots and JSON manifest are test artifacts. Native CI code is not yet locally executed (no emulator/SDK here); results must be judged by fresh CI, including OCR false-negative review. This does not replace existing isolated SAF lifecycle tests or physical device tests.
