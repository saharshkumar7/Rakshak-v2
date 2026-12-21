# 🛡️ Rakshak: AI shield against scams, fakes & expired

**🌐 Live app: https://saharshkumar7.github.io/Rakshak-v2/** · **⬇️ [Windows & Android apps](https://github.com/saharshkumar7/Rakshak-v2/releases/latest)** · **🎤 [Pitch script](docs/PITCH-SCRIPT.md)**

> Built for the SDG Innovation Challenge · SDG 16 · 3 · 10 · 4

**Know before you trust.** A free AI shield that runs on any phone. It:

- ⚡ **Real time everywhere**: live call listening on the website, Android app and Windows app; live camera that reads messages, QR codes and labels as you point; live scam alerts from Indian news, refreshed every 6 hours.
- 📞 **Call Shield**: listens to a call on speaker and flags scam tactics live (digital arrest, fake KYC, fake emergency), then sounds a full-screen alarm.
- 💬 **Message & Link X-ray**: shows risk while you type. Finds look-alike and phishing links, highlights every scam phrase, and explains why.
- 📲 **UPI QR X-ray**: catches the "scan to *receive* money" trap and fake "refund desk" payees.
- 💊🍪 **Label scan**: medicine expiry, food health grade, hidden sugar and misleading claims (from the LabelLens engine).
- 🎮 **Scam or Safe?**: a swipe quiz that trains the whole family.
- 🆘 **I was scammed (SOS)**: first-hour checklist + complaint writer for 1930 / cybercrime.gov.in.
- 📚 **Scam Library**: the 12 most common scams in India, read aloud.
- 🌍 **SDG Impact**: SDG 16, 3, 10 and 4, with an impact calculator.
- 👵 **Senior mode** (big text, slow voice), light / dark theme, shareable warning images.
- 🔊 Speaks every verdict in **Hindi or English**. One-tap **WhatsApp warning** to family. Links to **1930**, cybercrime.gov.in and Sanchar Saathi.

Messages, links and photos are checked **on the device**. Live call listening uses the browser's or phone's speech service (the Windows app listens offline). No build step.

## Family Mandate

Risky payments wait for a calm second person. A grandparent pairs with a family member over
WhatsApp; each phone makes its own signing key (Ed25519, or P-256), which never leaves it. Payments
over a limit, first payments to someone new, look-alike payees, payments the QR check flags, or a
payment someone on the phone is pushing are **held** until the family member approves on their own
phone. Approvals are signed, bound to that exact payment, valid for 30 minutes and usable once, so a
scammer cannot fake or reuse one. No server: the signed messages travel as WhatsApp links.

- `js/mandate-core.js` (rules, keys, signed links; runs in Node for tests) and `js/mandate.js` (screens).
- `node --test tests/mandate.test.cjs`
- With the [Sutradhar](https://github.com/akshatinnovate-png/Sutradhar-BFSI) bank, the family's
  answer also releases or cancels payments **the bank** holds, which covers payments made outside this app.

## Run
`start.bat` (or `python -m http.server 8090`) → http://localhost:8090

## Files
```
index.html            all screens
css/rakshak.css       "Midnight Plasma" design system
js/fx.js              WebGL aurora, particles, shockwaves, tilt, sound synth
js/scam-data.js       11 scam tactics, 40+ patterns (EN / HI / Hinglish), brand domains
js/scam-engine.js     scoring, link X-ray, UPI parser
js/scam-samples.js    demo messages, scripted calls, quiz cards
js/i18n-rk.js         Hindi + English UI text
js/app.js             screens, Call Shield, scanner, quiz, log
js/engine/*           LabelLens OCR + medicine/food analyser
```
See **PITCH.md** for the 3-minute presentation script and judge Q&A.

Disclaimer: general guidance only. Not legal, financial or medical advice. All demo names, numbers and links are made up.

## Deploy to GitHub Pages
1. Create a new GitHub repository and upload **everything in this zip** (keep the `.github` folder).
2. Repository **Settings → Pages → Source: GitHub Actions**.
3. The workflow in `.github/workflows/pages.yml` publishes the site on every push to `main`.
   Your link will be `https://<your-username>.github.io/<repo-name>/`.

## Desktop (.exe) and Android (.apk)
- `packaging/desktop`: Electron wrapper. `npm install`, copy the web files into `app/`, then `npm run dist`.
- `packaging/android`: a WebView app with native text-to-speech. `packaging/build-apk.sh` builds it with the Android build-tools (no Gradle).
