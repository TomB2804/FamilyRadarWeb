# FamilyRadar Web 2.0 (iPhone & Android)

Web-Version von FamilyRadar für GitHub Pages. Nutzt dieselbe Firebase-Datenbank wie die Android-App – iPhone und Android sehen sich gegenseitig auf einer Karte.

- Name + Familien-Code eingeben (derselbe Code wie in der App)
- 📡 Standort dauerhaft teilen (wird gemerkt, Beenden nur mit Bestätigung), 🔆 Bildschirm wach halten
- 🆘 SOS-Alarm an die Familie, 💬 Status, Online-Anzeige, 📞 Anrufen, 🧭 Route, 🗑 Einträge entfernen
- 🗺️ OpenStreetMap-Karte mit Pins und Genauigkeitskreis, Liste mit Entfernung und Akku
- PWA: über Safari „Zum Home-Bildschirm“ als App ablegen

**iPhone-Grenze:** Apple erlaubt Web-Apps keinen Standort im Hintergrund – das iPhone teilt nur, solange die Seite offen ist. Ansehen geht jederzeit.

Technik: Firebase Realtime Database + anonyme Anmeldung (JS SDK), Leaflet/OpenStreetMap.

## Einrichtung
Repo **öffentlich**, Pages-Quelle **GitHub Actions**. Die Firebase-Zugangsdaten stehen in `site/app.js` (Firebase-Client-Keys sind für den Web-Einsatz gedacht; Schutz über Datenbankregeln + Familien-Code).

Erstellt von Tom (TomB2804), programmiert mit Claude.
