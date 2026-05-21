# ALX TCG Voorraadapp

React/Express app voor Pokemon TCG voorraad, inkoop/ruil, verkooplog, analyse, CSV-export/import, backups en fotoherkenning.

## Lokaal starten

```bash
npm install
npm run start
```

Open daarna:

```text
http://localhost:3000
```

Voor iPhone op hetzelfde wifi-netwerk gebruik je het lokale IP-adres van de pc met poort 3000, bijvoorbeeld:

```text
http://192.168.2.8:3000
```

## Belangrijk

`.env`, `node_modules`, `dist` en grote gegenereerde databestanden staan niet in GitHub. De app kan zonder `data/local_cards.json` terugvallen op online kaartdata. Gebruik de lokale Codex-backup zip om exact dezelfde databasebestanden terug te zetten.

## Handige scripts

```bash
npm run lint
npm run build
npm run import:swsh-promos
npm run import:missing-pkmncards-sets
npm run compare:pkmncards-sets
```
