# ALX TCG op iPhone gebruiken

Deze app is nu voorbereid als iPhone-installable web app.

## Snelste manier: op beginscherm zetten

1. Start de app op je computer:

   ```bash
   npm run build
   npm run start
   ```

2. Zoek het lokale IP-adres van je computer.

   Op Windows:

   ```powershell
   ipconfig
   ```

   Gebruik het `IPv4 Address`, bijvoorbeeld `192.168.1.25`.

3. Open op je iPhone Safari en ga naar:

   ```text
   http://JOUW-IP-ADRES:3000/
   ```

   Voorbeeld:

   ```text
   http://192.168.1.25:3000/
   ```

4. Tik op de deelknop in Safari.
5. Kies `Zet op beginscherm`.
6. Open daarna `ALX TCG` vanaf je beginscherm.

Let op: je computer moet aan blijven staan en de server moet draaien zolang je de app via dit lokale adres gebruikt.

## Echte iOS app / App Store build

Voor een echte `.ipa` of App Store app heb je nodig:

- een Mac met Xcode,
- een Apple Developer account,
- een plek waar de Express backend draait, bijvoorbeeld een VPS, Render, Railway, Fly.io, of je eigen server.

De huidige app heeft een Node/Express backend (`server.ts`) voor zoeken, OCR, image matching en Cardmarket waarde. Die backend moet online bereikbaar zijn voor een echte iPhone app.
