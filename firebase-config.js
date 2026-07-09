// 1. Rename this file to "firebase-config.js" (same folder as index.html).
// 2. Go to https://console.firebase.google.com -> create a free project
//    -> Build > Firestore Database > Create database (start in "production mode")
//    -> Build > Authentication > Sign-in method > enable "Anonymous"
//    -> Project settings (gear icon) > General > "Your apps" > Add app > Web (</>)
//    -> Copy the firebaseConfig object it gives you and paste the values below.
// 3. Commit firebase-config.js to your repo and push. GitHub Pages will serve it.
//    (See README.md for full step-by-step setup and the Firestore security rules to paste in.)

const firebaseConfig = {
  apiKey: "AIzaSyBhmhBEFA9ys5e8eh9UQICpW1EpZrwWNuo",
  authDomain: "bau-betting-app.firebaseapp.com",
  projectId: "bau-betting-app",
  storageBucket: "bau-betting-app.firebasestorage.app",
  messagingSenderId: "858884619878",
  appId: "1:858884619878:web:fa01f86b8f3b820c5777a7",
  measurementId: "G-11XXDXTMWP"
};
