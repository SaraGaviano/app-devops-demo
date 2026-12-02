# Scenari demo T09–T13 (e T14, T22)

Runbook per eseguire gli scenari dal vivo sul repo e sull'istanza. I test unitari in `tests/gate/` coprono gli
stessi casi senza ServiceNow (`npm test`). Le approvazioni e i cambi di stato delle CHG si fanno **da SOW** con le
identita' umane: la pipeline e l'utente di integrazione non approvano mai nulla.

Precondizioni comuni: CHG con numero **univoco** su `change_request` (CHG0030028/0030017/0030018 hanno record omonimi:
il gate le rifiuta come `CHG_AMBIGUOUS`), dichiarate in `release/manifest.json` con `number` e `sys_id`; workflow su `main`;
Environment `dev`/`test`/`prod`; secrets `SN_GATE_*` e `SN_EVIDENCE_*`, variabile `SN_INSTANCE_URL`.

Avvio TEST: `gh workflow run release-test.yml -f cast_result=OK|KO`
Avvio PROD: `gh workflow run release-prod.yml -f test_run_id=<id run TEST>`

| Scenario | Precondizioni su ServiceNow / manifest | Comando | Esito atteso |
|---|---|---|---|
| T21 percorso riuscito | CHG approvata e in Implement; CTASK "Autorizzazione funzionale" chiuso (successful) | TEST con `cast_result=OK`; poi chiudere il CTASK "Collaudo" in SOW; poi PROD | Gate TEST e PROD ALLOW, deploy, evidenze nelle work notes della CHG |
| T09 CHG rifiutata | CHG rifiutata (approval=rejected) o annullata | TEST (OK) | Gate DENY `CHG_REJECTED` / `CHG_CANCELED`, deploy non eseguito |
| T10 CAST KO | CHG pronta come in T21 | TEST con `cast_result=KO` | Job CAST verde (evidenza KO), gate DENY `CAST_KO`, nessun deploy |
| T11 approvazione funzionale mancante | CTASK "Autorizzazione funzionale" aperto | TEST (OK) | Gate in attesa (polling 15 s) fino a 120 s poi DENY `WAIT_TIMEOUT`; chiudendo il CTASK durante l'attesa passa |
| T12 due CHG, una non approvata | Manifest con due CHG; una con approval=requested | TEST, poi PROD | DENY `CHG_NOT_APPROVED` sulla sola CHG indicata |
| T13 digest PROD ≠ TEST | Run TEST A accettata; modificare l'app e fare una run TEST B (CAST KO oppure non accettata) | PROD con `test_run_id=A` e `package_run_id=B` | DENY `TEST_DIGEST_MISMATCH` |
| T14 ServiceNow non raggiungibile | Cambiare temporaneamente `SN_INSTANCE_URL` con un host irraggiungibile | TEST | Gate `UNAVAILABLE` (exit 12), nessun deploy |
| T22 cambio perimetro | Commit/branch con una CHG non presente nel manifest | TEST | DENY `UNDECLARED_CHANGE` |

Codici di uscita di `scripts/gate/cli.js`: 0 ALLOW · 10 DENY · 11 timeout di attesa · 12 ServiceNow non disponibile · 13 errore di configurazione.
