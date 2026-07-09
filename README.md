# Matchday Pool — World Cup betting pool for friends

A small web app for running a private, INR-denominated betting pool on the FIFA World Cup with
your friends. Anyone with the link can pick their name, see match odds, place a bet, and check
a live leaderboard. One trusted person (the "admin") adds matches, keeps odds updated, and enters
results.

**What this app does:** tracks bets and calculates a settlement ledger (who's up, who's down, who
owes whom).
**What it doesn't do:** move real money. There's no payment gateway — settle up with your friends
however you already do (UPI, cash, etc.) using the numbers the app shows you.

A quick note: informal betting pools like this sit in a legal grey area in a lot of places,
including much of India, where sports betting rules vary by state. This is meant for a private
group of friends, not a public or commercial betting service — worth a sanity check against your
local rules before you run it for real stakes.

---

## How it works

- **Odds are entered by hand**, not pulled live. Free-tier sports odds APIs don't cover the World
  Cup (that needs a paid plan), so the admin pastes in odds from wherever they check them —
  Bet365, Betfair, Google's match panel, whoever. This also means odds can't be pulled out from
  under a bet after someone's placed it: every bet locks in the odds shown at the time it was
  placed.
- **Money model:** one person (whoever holds the group's cash/UPI) acts as the "house" — collects
  stakes, pays out winners at their locked-in odds after a result is entered. The **Settle Up**
  tab shows each person's net position against that person.
- **Data:** stored in a free Firebase project so everyone sees the same live pool from a static
  GitHub Pages site. Nobody needs to run a server.

---

## 1. Set up Firebase (free, ~5 minutes)

1. Go to [console.firebase.google.com](https://console.firebase.google.com) and create a new
   project (Google Analytics isn't needed — you can turn it off).
2. **Build → Firestore Database → Create database.** Start in **production mode**, pick any
   region.
3. **Build → Authentication → Get started → Sign-in method → Anonymous → Enable.** This lets the
   app tell "someone using the site" apart from a random bot, without anyone needing to create a
   login.
4. **Project settings (gear icon, top left) → General → Your apps → </> (Web).** Register an app
   (nickname doesn't matter, skip hosting). Copy the `firebaseConfig` object it shows you.
5. In this folder, rename `firebase-config.sample.js` to `firebase-config.js` and paste your
   values in.

### Lock down Firestore

In **Firestore Database → Rules**, replace the default rules with:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if request.auth != null;
    }
  }
}
```

This means only people who've loaded your app (and so got an anonymous sign-in) can read or
write data — reasonable for a friend group. It is **not** strong security: anyone with the link
can still place bets as anyone, and the "admin PIN" inside the app is just a shared password, not
real access control. Don't put anything sensitive in this pool beyond what you're comfortable
sharing with your betting group.

## 2. Deploy to GitHub Pages

1. Create a new GitHub repo and push everything in this folder to it (including your new
   `firebase-config.js` — it's meant to be public, since it only identifies which Firebase
   project to talk to, not a secret key).
2. In the repo: **Settings → Pages → Source → Deploy from a branch → main → / (root) → Save.**
3. GitHub gives you a URL like `https://yourname.github.io/your-repo/` within a minute or two.
   Share that with your friends.

## 3. Run the pool

1. Open the site. Go to the **Admin** tab and set a pool name + PIN (share the PIN only with
   whoever should be allowed to add matches / enter results).
2. Add matches: team names, stage (e.g. "Quarter-final"), kickoff time, and the three decimal
   odds (win A / draw / win B).
3. Everyone else opens the link, adds their name at the top, and places bets from the **Matches**
   tab before kickoff.
4. Lock a match manually if you want betting to close early, or just leave it — once you enter a
   result the match is done regardless.
5. After full time, go to **Admin** and tap the correct result. Bets settle instantly and the
   **Settle Up** tab updates.

### Wiring up a live odds feed later (optional)

If you want real market odds instead of manual entry, the closest reputable free World Cup
coverage: The Odds API's free tier only covers NBA/MLB — their World Cup 2026 market is on a
paid tier (currently their Business plan). If you get a key, you'd fetch from their `/v4/sports/`
endpoint client-side in `assets/app.js` and pre-fill the odds fields in the "Add a match" form
instead of typing them in. Keep the manual override either way — bookmaker feeds go stale or
suspend markets mid-match.

---

## File structure

```
index.html                    — page shell, tabs, Firebase script includes
assets/styles.css             — design system (scoreboard/ticket look)
assets/app.js                 — all app logic (Firestore, betting, settlement)
firebase-config.sample.js     — copy to firebase-config.js and fill in
```

No build step, no npm install — it's plain HTML/CSS/JS and works straight from GitHub Pages.
