# iobroker.cpt
Test Test Chargepoint Chargingg station


## 0.7.12 – Benachrichtigungen

- Pro Ladestation wird am unveränderten Fahrzeugstandort nur einmal automatisch benachrichtigt.
- GPS-Bewegungstoleranz standardmäßig 100 m; eine neue Position außerhalb der Toleranz muss nach mindestens 30 Sekunden bestätigt sein.
- Der konfigurierte Cooldown wird tatsächlich angewendet (Standard für neue Instanzen: 60 Minuten; vorhandene Werte bleiben erhalten).
- Verfügbarkeit wird durch zwei aufeinanderfolgende erfolgreiche Abfragen bestätigt. Ein belegter, unbekannter oder vorübergehend nicht erreichbarer Ladepunkt entsperrt die Benachrichtigung nicht.
- Die Sperre wird in `tools.notificationMemory` dauerhaft gespeichert; Testmeldungen bleiben davon unabhängig.
- Bei der ersten Installation/aktualisierten Instanz ohne Sperrhistorie kann nach zwei erfolgreichen Abfragen eine initiale Benachrichtigung erfolgen.


## 0.7.13 – Neue Lademöglichkeit bei geparktem Fahrzeug

- Eine erneute Meldung am unveränderten Standort ist möglich, wenn **alle** Ladepunkte in zwei aufeinanderfolgenden gültigen Abfragen als belegt/laden bestätigt wurden und danach mindestens ein Ladepunkt in zwei gültigen Abfragen frei ist.
- Änderungen zwischen 1/2 und 2/2 frei, isolierte Statuswechsel, unbekannte/offline Ladepunkte und API-Fehler lösen keine erneute Freigabe aus.
- Der konfigurierte Cooldown gilt auch bei erneuter Verfügbarkeit. Ist er noch aktiv, wird die Meldung erst nach seinem Ablauf gesendet, sofern die Station dann noch bestätigt frei ist und die SoC- und Distanzfilter erfüllt sind.
- Die Freigabe und der bisherige Sendezeitpunkt bleiben über Adapter-Neustarts erhalten. Der bestehende Sperrspeicher aus 0.7.12 wird übernommen.
