# iobroker.cpt
Test Test Chargepoint Chargingg station


## 0.7.12 – Benachrichtigungen

- Pro Ladestation wird am unveränderten Fahrzeugstandort nur einmal automatisch benachrichtigt.
- GPS-Bewegungstoleranz standardmäßig 100 m; eine neue Position außerhalb der Toleranz muss nach mindestens 30 Sekunden bestätigt sein.
- Der konfigurierte Cooldown wird tatsächlich angewendet (Standard für neue Instanzen: 60 Minuten; vorhandene Werte bleiben erhalten).
- Verfügbarkeit wird durch zwei aufeinanderfolgende erfolgreiche Abfragen bestätigt. Ein belegter, unbekannter oder vorübergehend nicht erreichbarer Ladepunkt entsperrt die Benachrichtigung nicht.
- Die Sperre wird in `tools.notificationMemory` dauerhaft gespeichert; Testmeldungen bleiben davon unabhängig.
- Bei der ersten Installation/aktualisierten Instanz ohne Sperrhistorie kann nach zwei erfolgreichen Abfragen eine initiale Benachrichtigung erfolgen.
