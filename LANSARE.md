# De făcut înainte de lansare (plăți live)

Listă ținută în repo, ca să nu depindă de memoria unei conversații. Bifează `[x]` ce ai terminat.
Ultima actualizare: 16 decembrie 2026.

## Pe scurt: ce ai de făcut tu, în ordine

1. **Firma**: înființarea, apoi datele ei (denumire, CUI, nr. Registrul Comerțului, sediu) în Termeni și Confidențialitate.
2. **Jurist**: verificarea textelor de pe `/retragere`, din Termeni și din Confidențialitate (OUG 18/2026 n-a putut fi citită în textul oficial; amenzile de 5.000–15.000 lei sunt din articole, neverificate).
3. **Contabil**: plătitor / neplătitor de TVA, `TVA_PROC`.
4. **E-mail** (Brevo sau Resend): DNS în Cloudflare, `BREVO_API_KEY`, `EMAIL_FROM`, `FEEDBACK_TO`. Fără el, confirmarea retragerii apare doar pe ecran.
5. **Stripe**: cont pe firmă, chei live, webhook, `STRIPE_TERMENI=1`, opțional `CURS_EUR_REZERVA`, la final `PLATI_ACTIVE=1` după o plată de probă.
6. **Oblio**: cont și variabile; `OBLIO_SPV=1` după legarea de SPV.
7. **`OBLIO_ENC_KEY`**: memento programat pe 16 decembrie 2026, 18:40.
8. **Workers Paid** (5 $/lună): **obligatoriu înainte de lansare**, nu doar „la primii clienți” (motivele: secțiunea 5, „Ce ai de făcut tu după auditul din 16 decembrie”).
9. După Workers Paid: variabila `CRON_BUGET` = `800` în Cloudflare (detalii tot acolo).

Detaliile fiecărui pas sunt mai jos.

## 1. Firma și textele legale (blochează tot restul)

- [ ] Înființarea firmei (SRL / PFA). Fără ea nu se pot porni Stripe, Oblio și facturarea.
- [ ] **Termeni** (`public/termeni.html`) și **Confidențialitate** (`public/confidentialitate.html`): pune datele firmei (denumire, CUI, nr. Registrul Comerțului, sediu, e-mail de contact). Operatorul de date trebuie numit cu datele firmei.
- [ ] În termeni, scoate fraza „suntem în faza de testare, nu încasăm plăți” și adaugă partea de abonament:
  - prețuri, perioadă, reînnoire automată, cum se oprește;
  - informațiile cerute de Legea 365/2002 (comerț electronic) și OUG 34/2014 (contracte la distanță, inclusiv dreptul de retragere de 14 zile și când se pierde la conținut digital furnizat imediat, cu acordul clientului);
  - ANPC / SAL (link-urile pentru consumatori). Platforma europeană SOL/ODR a fost închisă pe 20 iulie 2025 (Regulamentul UE 2024/3228), deci linkul SOL nu mai e cerut; de verificat cu juristul doar forma cerută acum de ANPC pentru SAL.
- [ ] **Funcția de retragere online** (OUG 18/2026, obligatorie din 19 iunie 2026): partea tehnică e gata și publicată (15.12.2026): pagina `/retragere` cu butonul „Confirmați retragerea”, confirmare pe ecran și pe e-mail (număr, dată și oră), legături „Retrageți-vă din contract aici” în subsolul tuturor paginilor, în aplicație (Cont → Abonament) și în e-mailul de bun venit. Rămân pentru tine:
  - un jurist să verifice textele de pe `/retragere`, din termeni și din confidențialitate;
  - fiecare cerere ajunge în administrare, la „Probleme” (și pe e-mail, după pasul 2). În cel mult 14 zile: oprești abonamentul din Stripe și returnezi banii, mai puțin zilele folosite (clientul a cerut pornirea imediată la plată);
  - lista cererilor: API-ul de administrare, acțiunea `retrageri`.
- [ ] În confidențialitate, adaugă procesatorii care intră la lansare: **Stripe** (plăți), **Oblio** (facturi), **Brevo** sau **Resend** (e-mail). Cloudflare și Anthropic sunt deja trecuți. (Brevo e trecut deja la reamintirile de plată; dacă alegi Resend, schimbă acolo.)
- [ ] **Modelele de contract și certificatul de garanție din aplicație** (pentru clienții meseriașilor), de arătat juristului împreună cu termenii. Lipsuri găsite la 15.12.2026 (detaliile sunt în conversație): informarea consumatorului despre retragerea în 14 zile la contractele semnate la client acasă (OUG 34/2014) și, pe certificatul de garanție, mențiunea despre garanția legală de conformitate (OUG 140/2021).
- [ ] Discuție cu un contabil: plătitor / neplătitor de TVA la început, `TVA_PROC`, taxarea inversă și cota 0% din facturile făcute în aplicație (XML-ul trece deja validatorul ANAF, dar încadrarea fiscală o hotărăște contabilul).

## 2. E-mail (obligatoriu la lansare)

De ce: fără e-mail configurat, codul gratuit se arată pe ecran. Asta înseamnă că:
- adresa nu e verificată (oricine poate scrie orice e-mail);
- cine își pierde codul nu îl mai poate primi din nou;
- alertele (facturi eșuate) și feedback-ul nu ajung la tine pe e-mail, ci doar în pagina de administrare.

Pași:
- [x] Cont la Brevo. Domeniul `adevio.ro` autentificat prin integrarea cu Cloudflare (16 decembrie 2026): DKIM și DMARC bifate, expeditor `Adevio <contact@adevio.ro>` verificat. SPF-ul rămâne cel de la Zoho (Brevo nu-l cere).
- [ ] **Cheia API Brevo „adevio-site” expiră pe 16 decembrie 2027.** Înainte de data asta: Brevo → SMTP & API → API Keys → cheie nouă (Restricted, Transactional email: **All**, restul None), pusă în Cloudflare la `BREVO_API_KEY` în locul celei vechi, apoi Deploy.
  - Brevo dezactivează și o cheie nefolosită 90 de zile. Ca să nu se întâmple în lunile fără e-mailuri, serverul face pe 1 și 15 ale lunii, la rularea de la 9:17, o citire de statistici la Brevo (nu trimite nimic; `plata.js` → `brevoViu`). Dacă Brevo răspunde cu eroare, primești alertă.
- [x] În Cloudflare → Worker → Settings → Variables and Secrets (16 decembrie 2026: puse `BREVO_API_KEY` și `OBLIO_ENC_KEY` ca Secret; `EMAIL_FROM` și `FEEDBACK_TO` sunt acum în `wrangler.jsonc` la `vars`, deci se pun singure la fiecare publicare):
  - `BREVO_API_KEY` (sau `RESEND_API_KEY`), ca **Secret**;
  - `EMAIL_FROM` (ex. `Adevio <contact@adevio.ro>`);
  - `FEEDBACK_TO` (adresa ta, unde vin alertele și feedback-ul).
- [x] Test: din pagina de administrare (fila Lansare → „Trimite e-mail de probă”) — **reușit pe 16 decembrie 2026, a ajuns în Zoho.** Rămâne: cere un cod gratuit cu o adresă a ta și verifică să nu ajungă în Spam.
- [x] Verifică `https://adevio.ro/api/plata/stare`: trebuie `"email":true` (verificat 16 decembrie 2026).
- [ ] **Backup pe e-mail** (făcut în aplicație, v6.74): pornește singur când e-mailul e configurat. Implicit la 14 zile de la primele date, sau la 7 zile ori oprit, din Cont → Date; plus butonul „Trimite acum pe e-mail” (cel mult 3 pe zi). Arhiva mică trece prin server doar cât se trimite; cea mare stă 30 de zile la un link privat (vezi mai jos).
  - Limita Brevo: un e-mail are cel mult 20 MB, iar atașamentele e bine să fie sub 4 MB fiecare. De aceea (v6.75): arhiva de până la 3,5 MB vine atașată; peste, stă 30 de zile în KV (`bkf:<cheie aleatoare>`) și e-mailul are un link `adevio.ro/api/backup/<cheie>`. Maximum 24 MB de arhivă.
  - După ce merge: pe pagina principală, în nota de la „Siguranța datelor” și în întrebarea „Unde se păstrează datele?”, scot „pornește odată cu lansarea”.
- [ ] **Reamintiri automate de plată** (v6.76): pornesc singure când e-mailul e configurat. Le pornește fiecare meseriaș din Restanțe; serverul le trimite zilnic (cronul de la 07:17 UTC), la 3 și la 10 zile după scadență, în numele firmei lui, cu răspunsul la e-mailul firmei (Cont → Datele firmei). Cod: `reamintiri.js`; ce s-a trimis se notează în datele contului (`rml_<factură>`).
  - Limite: cel mult 20 de e-mailuri pe cont și 200 pe rulare (Brevo gratuit: 300 pe zi, împărțite cu codurile, backup-urile etc.). Dacă trec mulți clienți pe reamintiri, treci pe un plan Brevo plătit și mărește `PE_RULARE`.
  - Test după configurare: un cod de test cu o factură scadentă de 3 zile și e-mailul tău la client; a doua zi dimineață trebuie să vină mesajul, iar în Restanțe să apară „Reamintire trimisă”.
- [ ] **Curs BNR** (`/api/curs`, v6.76): după publicare, verifică `https://adevio.ro/api/curs` (trebuie să dea cursul EUR al zilei). Cursul vine din fișierele XML publice ale BNR. Din decembrie 2026 firewall-ul BNR refuză des serverele: `www.bnr.ro` aproape mereu, `curs.bnr.ro` cam o dată din două. De aceea serverul încearcă de 6 ori (întâi curs.bnr.ro), păstrează în KV (`curs:<an>`) tot ce primește și le aduce singur în fiecare dimineață (cronul de la 07:17 UTC). Dacă BNR nu răspunde, aplicația îi cere omului cursul (îl scrie de mână, de pe bnr.ro), deci factura nu se blochează.
- [ ] **Facturi primite din SPV → deviz** (v6.77). Încărcarea din fișiere (.xml/.zip din SPV) merge deja, la toate pachetele. Aducerea **automată** de la ANAF pornește doar după pașii de mai jos (până atunci aplicația scrie „pornește în curând”):
  1. Pe anaf.ro: Servicii Online → Înregistrare utilizatori → **Dezvoltatori aplicații** → „Înregistrare pentru API-uri” (cont cu e-mail și parolă; dacă ai deja cont de portal, îl folosești).
  2. Intri cu contul → „Editare profil Oauth” → **Gestionare aplicații**: denumire `Adevio`, serviciul **E-Factura**, Callback URL exact `https://adevio.ro/api/spv/callback` → „Generare Client ID”. Notezi **Client ID** și **Client Secret**.
  3. În Cloudflare → Workers → adevio → Settings → Variables and Secrets: adaugi secretele `ANAF_CLIENT_ID` și `ANAF_CLIENT_SECRET`. Recomandat și `OBLIO_ENC_KEY` (memento-ul din 16 decembrie): cu el, cheile de acces ANAF ale clienților se păstrează criptate (fără el, se păstrează necriptate în KV, ca la Oblio).
  4. Test cu firma ta: în aplicație, pe laptopul cu stickul de certificat, Facturi din SPV → „Conectează SPV” → alegi certificatul și PIN-ul → te întoarce în aplicație și apar facturile primite în ultimele 60 de zile. Apoi „Verifică acum” trebuie să spună „Nicio factură nouă”.
  - Cum merge: fiecare meseriaș se conectează o dată, cu certificatul lui (trebuie să aibă drept SPV pe firmă: reprezentant legal, desemnat sau împuternicit). Token-ul de acces ține 90 de zile și se reînnoiește singur; cel de reînnoire ține 365 de zile, după care omul se conectează din nou (aplicația îi spune). Cronul de la 07:17 UTC aduce zilnic facturile noi: cel mult 40 pe cont la o trecere, 150 de conturi pe rulare. ANAF permite 1000 de cereri pe minut.
  - Partea care nu a putut fi încercată de aici (fără Client ID și certificat): cererile reale către logincert.anaf.ro și api.anaf.ro. Formatul lor e luat din procedura oficială ANAF (OAuth) și dintr-un SDK public; la primul test cu certificatul tău verificăm împreună.

## 3. Plăți (Stripe)

- [ ] Cont Stripe pe firmă, verificat. Cheile **live** (nu test).
- [ ] Secrete: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.
- [ ] Webhook în Stripe către `https://adevio.ro/api/plata/webhook`, cu evenimentele: `checkout.session.completed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`.
- [ ] În Stripe → Settings → Public details: link la termeni și confidențialitate; apoi `STRIPE_TERMENI=1`. Cu el pornit, la plată apare bifa obligatorie: „Sunt de acord cu Termenii Adevio și cer ca abonamentul să înceapă imediat. Știu că, dacă mă retrag din contract în 14 zile, plătesc doar zilele folosite.”
- Prețurile sunt în euro (Deviz 4 €, Meseriaș 6 €, Firmă 12 € pe lună; 40 / 60 / 120 € pe an; 100 de citiri în plus 4 €; coleg în echipă 3 € pe lună). La plată se convertesc în lei la cursul BNR din ziua plății (`plata.js`, `cursEur`), factura Oblio e în lei. Reducerea de lansare -30% a fost scoasă (15 decembrie 2026).
- Poza din hero (`public/img/foto-hero-v2.jpg`: cască, planuri, nivelă) e de pe Pexels, licența Pexels (https://www.pexels.com/license/): folosire gratuită, inclusiv comercială, fără credit obligatoriu (16 decembrie 2026).
- Citirile cu AI sunt incluse doar în pachetele plătite (Deviz 50, Meseriaș 200, Firmă 1.000 pe lună). Gratuit și proba de 30 de zile (tot ce are Firmă) nu mai au citiri incluse; pachetul de 100 de citiri la 4 € se poate cumpăra și pe Gratuit (16 decembrie 2026, `plata.js`: `GRATUIT.citiri=0`, `PROBA.citiri=0`). Codul gratuit se cere pe e-mail, după lansare.
- [ ] Opțional: `CURS_EUR_REZERVA` (ex. `5.10`), cursul folosit doar dacă bnr.ro nu răspunde și nu există curs salvat din ultimele 10 zile. Fără el, plata se oprește cu un mesaj până revine BNR.
- [ ] De știut: la abonament, suma în lei se fixează la prima plată; reînnoirile Stripe iau aceeași sumă în lei, nu recalculează cursul.
- [ ] `TVA_PROC` după ce hotărăște contabilul.
- [ ] `PLATI_ACTIVE=1` abia la final, după un test cap-coadă: plată cu card real (sumă mică), webhook primit, cod activ, factură emisă, e-mail primit, apoi oprirea abonamentului.

## 4. Facturare (Oblio)

- [ ] Cont Oblio pe firmă. Secrete / variabile: `OBLIO_EMAIL`, `OBLIO_SECRET`, `OBLIO_CIF`, `OBLIO_SERIE`, `OBLIO_TVA_NUME` (vezi în administrare, „tva”).
- [ ] `OBLIO_SPV=1` doar după ce ai legat Oblio de SPV (e-Factura).
- [ ] Test: o factură de probă și verificarea ei în Oblio și în SPV.
- [ ] **Starea în SPV și trimiterea automată după 4 zile (v6.82, 16 decembrie 2026).** În aplicație: Cont → Încărcare în SPV („Eu, cu XML” / „Prin Oblio” / „Direct din Adevio · în curând”). Pe server: al doilea cron `47 7 * * *` (9:47 ora României, `oblio.js` → `zilnic`) citește din Oblio starea facturilor netrimise (`/docs/invoice/list` cu `withEinvoiceStatus`) și, la cine a pornit trimiterea automată, trimite în SPV (`/docs/einvoice`) facturile din Oblio netrimise la 4 zile de la emitere, o singură încercare pe factură. Rezultatul se scrie ca înregistrare `spvs_<factură>`. Facturile care nu sunt în Oblio nu se creează automat (ar primi alt număr). Limite: 20 de cereri Oblio pe cont și 40 pe rulare (Workers Free: 50 de cereri externe pe rulare).
  - Merge doar pentru codurile cu Oblio pornit din administrare și cu sincronizare (pachet plătit). Dacă cheia Oblio e criptată, are nevoie de `OBLIO_ENC_KEY`.
  - **Netestat cu un cont Oblio real.** Test la lansare: o factură trimisă în Oblio fără SPV, cu data emiterii mutată cu 4 zile în urmă; a doua zi după 9:47 verifici în Oblio că a plecat în SPV și în aplicație că scrie „la verificare ANAF” / „acceptată”.
  - SmartBill și FGO nu se leagă: API-urile lor nu trimit în SPV la cerere și nu spun dacă factura a ajuns (verificat 16 decembrie 2026). Hotărât: rămâne doar Oblio.

## 5. Securitate și limite

- [x] **Cheia Oblio a clienților (secretul `OBLIO_ENC_KEY` pus pe 16 decembrie 2026):** codul de criptare e gata și publicat (AES-GCM, `oblio.js`). Rămâne de pus secretul `OBLIO_ENC_KEY` în Cloudflare (32 de octeți aleatori, în base64). Fără el, cheile rămân necriptate ca înainte; după ce îl pui, cele vechi se criptează singure la prima folosire. Secretul nu se mai schimbă după aceea: dacă se pierde, clienții trebuie să-și reconecteze Oblio.
- [ ] **Datele după probă / după abonament** (hotărât și făcut, v6.75): zilnic la 9:17 (ora României; cron `17 7 * * *` UTC, `arhiva.js`), conturile care au date pe server și accesul încheiat de 15 zile primesc pe e-mail toate datele (zip, atașat sau link) cu un mesaj de mulțumire și invitație să revină; apoi datele se șterg de pe server. Nu se ating codurile manuale / de test. Cel mult 5 conturi pe zi.
  - Pornește doar cu e-mailul configurat. Pe Workers Free o rulare are 10 ms de procesor: pentru conturi mari (arhivare + zip) trebuie **Workers Paid**; până atunci, dacă o rulare pică, contul rămâne pe server și se reîncearcă a doua zi.
  - Test după lansare: un cod de probă cu `probaPana` mutat în trecut cu 16 zile (din admin sau KV) și o înregistrare sincronizată; a doua zi verifici e-mailul și că datele au dispărut de pe server.
- [ ] **Ce ai de făcut tu după auditul din 16 decembrie 2026** (partea de cod e reparată și publicată, v6.83):
  1. **Treci pe Workers Paid (5 $/lună) înainte de lansare.** În Cloudflare: Workers & Pages → Plans → Workers Paid. Dacă meniul s-a schimbat, caută „Workers Paid” sau mergi pe Manage Account → Billing. De ce e obligatoriu:
     - **KV: 1.000 de scrieri pe zi pe tot site-ul.** Am redus scrierile (rezumatul contului cel mult o dată pe oră, nu la 5 minute; „ultima folosire” a dispozitivului o dată pe zi, nu pe oră). Rămân totuși scrieri care cresc cu numărul de clienți: numărătoarea citirilor AI, copiile zilnice, starea legăturii SPV (una pe cont, pe zi) și codurile noi. Peste limită, scrierile eșuează până a doua zi. Asta înseamnă coduri noi care nu se salvează, dispozitive care nu se înregistrează și citiri nenumărate. Pe Paid limita practic dispare.
     - **50 de cereri externe la o rulare** (fetch către ANAF, Oblio, Brevo). Am despărțit rulările de dimineață în 4 (9:17 curs + arhivă, 9:27 reamintiri, 9:37 facturi primite din SPV, 9:47 stare SPV prin Oblio). Fiecare are un buget de 40 de cereri și o rotație: dacă nu ajunge bugetul, a doua zi începe de unde a rămas. Pe Free asta înseamnă, de exemplu, cel mult ~40 de e-mailuri de reamintire pe zi. Pe Paid limita e 10.000.
     - **10 ms de procesor la o rulare** pe Free: arhivarea conturilor mari și citirea datelor unui cont mare pot depăși.
  2. **După Workers Paid**, în Cloudflare → Worker-ul adevio → Settings → Variables and Secrets, adaugă variabila text `CRON_BUGET` = `800`. Rulările de dimineață procesează atunci toate conturile într-o zi (plafoanele din cod rămân: 200 de e-mailuri pe zi, 150 de conturi SPV, 40 de facturi pe cont). Fără variabilă, bugetul rămâne 40, sigur pentru Free.
  3. **Verificare după primul cron cu 4 rulări** (17 decembrie, după 9:50): Cloudflare → Worker → Logs / Cron Events. Ar trebui să vezi 4 rulări fără erori. Cheile `rot:rem`, `rot:spv`, `rot:oblio` din KV apar doar când există conturi de procesat.
  4. `https://adevio.ro/api/ai/stare` cere acum codul de test: `/api/ai/stare?cod=<COD_TEST>`. Fără cod răspunde 401, ca să nu arate nimănui setările serverului.
  - Testele serverului: `node --test tests/*.mjs` (9 teste: semnătura Stripe, sfârșitul zilei în ora României, citirile plătite fără dublare, dispozitive, rotația cron, SPV prin Oblio și bugetul, îmbinarea datelor în Durable Object). Le rulez eu înainte de publicări mari.
- [ ] Planul Cloudflare: pe Free, KV are 1.000 de scrieri și 100.000 de citiri pe zi, iar Worker-ul 100.000 de cereri pe zi. La primii clienți plătitori, trecerea pe **Workers Paid (5 $/lună)** e recomandată. Durable Objects (sincronizarea) merg și pe Free, în limitele planului.
- [ ] Pagina de administrare, „Coduri” / „Conturi”: citește toate codurile din KV la fiecare deschidere. Merge pentru zeci–câteva sute de coduri; peste asta trebuie un index (de refăcut când ajungi acolo).

## 6. După fiecare publicare

- [ ] `https://adevio.ro/api/plata/stare` și `https://adevio.ro/api/ai/stare?cod=<COD_TEST>` răspund.
- [ ] Aplicația se deschide, sincronizarea merge pe două dispozitive (Durable Object `ContSync`, migrarea `v1`).
- [ ] Cloudflare → Worker → Logs: fără erori noi.

## 7. Curățenie (după 2–4 săptămâni de la publicarea v6.65, adică nu înainte de ~28 decembrie 2026)

- [ ] Scoate din `worker.js` drumul vechi pentru AI (`prompt` trimis de aplicație), păstrat doar pentru telefoanele care încă au versiunea veche în cache.
- [ ] Șterge din KV copiile vechi `sync:<cod>` (au termen de 30 de zile și dispar singure).

## În așteptare: le pornesc când spui „start”

- [x] Pagina de test /proba-design a fost ștearsă (15.12.2026).
- [x] Meta description pe termeni, confidențialitate și oprire-abonament (15.12.2026).
- [x] **og.jpg** refăcută în stilul nou (15.12.2026), sursa în `tools/og.html`. WhatsApp și Facebook țin imaginea veche în cache câteva zile; pe Facebook se poate forța din „Sharing Debugger”.

## Făcut deja

- [x] Rapoarte de design Hallmark, Taste Skill, Impeccable și Jury (14 dec. 2026): `rapoarte/design-2026-12-14.md`. Nimic schimbat pe site; corecturile propuse se fac doar la cerere, întâi pe o pagină de test.
- [x] Stocarea în aplicație: IndexedDB, cu mesaj clar dacă nu mai e loc (v6.65).
- [x] Sincronizare fără pierderi la salvări simultane (Durable Object).
- [x] Limitele de citiri AI respectate și la cereri simultane; textul pentru AI îl alege serverul.
- [x] Facturi: XML validat la ANAF (CIUS-RO) pentru: normal, scutit 0%, taxare inversă, neplătitor de TVA, persoană fizică, storno.
- [x] Facturi: numărul se ia doar cu sincronizarea confirmată; fără internet apare mesaj și factura nu se emite (fără numere duble pe două dispozitive).
- [x] Fonturi și biblioteci găzduite pe adevio.ro (fără Google Fonts / CDN).
- [x] Texte: „cod gratuit pe e-mail” în loc de „cont gratuit”.
- [x] Calculatoarele verificate (14 decembrie 2026): curenții admisibili IEC 60364-5-52 (tabelele B.52.2 și B.52.4), căderea de tensiune, scara (Blondel), acoperișul, rețetele de beton (fișa Romcim), caloriferele (catalog Purmo, EN 442), debitarea (600 de cazuri aleatoare fără suprapuneri). Corectate: 3% cădere la iluminat, aluminiu doar de la 16 mm², 1,5 mm² doar cu 10 A, gradele IP pentru baie, nota pentru încălzirea în pardoseală.
- [x] Test complet al aplicației (14 decembrie 2026): factură din deviz (totaluri și PDF corecte), încasare parțială cu chitanță, încasare peste rest refuzată, backup și restaurare pe același dispozitiv și pe unul nou, firme multiple (date separate, ștergere completă), PIN (blocare, PIN greșit, „Am uitat PIN-ul”). Corectat: restaurarea unui backup vechi nu mai dă înapoi numerele de facturi/chitanțe și nu mai dublează datele de exemplu (v6.67).
- [x] **XML în PDF (`/factura-xml-pdf`), 16 decembrie 2026:** proprietarul a schimbat singur ultima coloană din PDF, care arată acum valoarea TVA a fiecărui produs în loc de cota (21%), plus aranjarea pe A4 (commit f14fc1b). Testat de el, merge bine. **Nu se modifică nimic pe această pagină fără să ceară el.**
- [x] **„Anunță-mă la lansare” (16 decembrie 2026):** formularul de pe prima pagină trimite acum la server (`/api/anunta`, `plata.js` → `anunta`). Înscrierile se salvează în KV (`wl:...`, 12 luni) și se văd în pagina de administrare, fila **Lansare** (cu „Descarcă CSV” și „Șterge”). Când e configurat e-mailul (Brevo, pasul 2), fiecare înscriere îți vine și pe `FEEDBACK_TO`. Limită: 5 înscrieri pe zi de pe aceeași conexiune. Formularul nu mai deschide aplicația de e-mail a vizitatorului: totul se trimite direct din pagină; dacă serverul nu răspunde, apare un mesaj să încerce din nou.
  - **La lansare:** scrie-le celor din listă (CSV), apoi șterge înscrierile.
- [x] **Proba de 30 de zile pornește la lansare (16 decembrie 2026, varianta B aleasă de proprietar).** Până atunci, cine cere cod e pe Gratuit (devize, oferte, calculatoare); site-ul (prima pagină, Întrebări, /proba) și aplicația (v6.87) spun „La lansare primești 30 de zile cu tot ce are Firmă”. Codurile primite înainte de lansare primesc proba de 30 de zile la prima deschidere a aplicației după ce pornesc plățile (`licenta` în `plata.js` pune atunci `probaPana`); cele noi o primesc la creare. Testat prin simulare: proba ține 30 de zile, apoi trece singură pe Gratuit.
- [x] **Graphify (16 decembrie 2026), unealtă de lucru, nu face parte din site:** instalat cu `pip install graphifyy && graphify install` (pachetul oficial `graphifyy` 0.9.130 de pe PyPI, sursa github.com/Graphify-Labs/graphify; numele are doi „y” pentru că „graphify” era luat). Pune skill-ul în `/root/.claude/skills/graphify/` și o regulă în `/root/.claude/CLAUDE.md`. Se folosește cu `/graphify .`: face un graf al legăturilor dintre fișierele proiectului, în dosarul `graphify-out/` (trecut în `.gitignore`, ca să nu ajungă pe site). E instalat doar în containerul sesiunii din cloud: într-o sesiune nouă se instalează din nou cu aceeași comandă. Versiunea plătită „Graphify Cloud” nu e necesară.

- [x] **Codul gratuit, în aplicație (16 decembrie 2026, v6.89).** Cât timp nu are cod: buton portocaliu „Primește codul gratuit” sus, în bara aplicației (pe telefon „Cod gratuit”), care dispare după ce își face codul; la fiecare deschidere a aplicației apare fereastra „Salvează-ți munca gratuit” cu câmpul de e-mail (după bulele de ajutor, înaintea turului). Apare și în Cont → Abonament. Pagina `/proba` rămâne, dar nu mai are buton pe site (cerința ta: codul se cere din aplicație).

- [x] **Gratuit pe 2 dispozitive și mutarea codului (16 decembrie 2026, v6.91).** Gratuit merge acum pe 2 dispozitive (telefon și laptop), fiecare cu datele lui (pe Gratuit nu se sincronizează). Când codul e folosit deja pe toate dispozitivele permise, aplicația arată „Mută codul pe acest dispozitiv”: serverul trimite un e-mail pe adresa codului (`/api/licenta/muta`, cel mult 3 cereri pe zi), linkul (o oră, o singură dată) deschide `/api/licenta/confirma`, unde omul alege dispozitivul vechi și îl scoate; înapoi în aplicație apasă „Am confirmat”. Butonul e și în Cont → Abonament. Mutările se notează în cod (`mutari`). Codurile fără e-mail (făcute de tine pentru testeri) primesc mesajul să-ți scrie; pe acelea le muți tu din administrare.
- [x] **E-mailul cu codul, rescris (16 decembrie 2026)** ca mesaj scurt de cont, nu de vânzare: subiect „Codul tău Adevio: ADV-…”, un singur buton, versiune text completă. Scos textul despre „30 de zile cu tot” (nu era adevărat înainte de lansare). Ajungea în Gmail la Spam/Promoții.
  - [ ] Brevo nu permite oprirea urmăririi linkurilor la e-mailurile tranzacționale (doar la Enterprise; verificat pe forumul Brevo). Dacă tot ajung în Spam după ce domeniul se „încălzește”: Google Postmaster Tools pentru adevio.ro și, eventual, trecere pe Resend (`RESEND_API_KEY`, codul există deja).
- [x] **E-mailul contului în aplicație și un singur cod gratuit pe dispozitiv (16 decembrie 2026, v6.93).** În Cont → Abonament apare „Contul tău (e-mail)” (la codurile de test, fără e-mail, nu apare). Serverul ține minte ce cod s-a folosit pe fiecare dispozitiv (`dv:<dispozitiv>`); dacă de pe același dispozitiv se cere un cod gratuit cu alt e-mail, refuză și retrimite codul existent pe adresa lui. Limită: dacă omul golește datele browserului sau folosește alt browser / fereastră privată, dispozitivul arată ca unul nou (fără conturi cu parolă nu se poate împiedica 100%); rămâne și limita de 5 coduri pe zi de pe aceeași conexiune. Bara „Versiune demo” nu mai apare cine are un cod activ.
