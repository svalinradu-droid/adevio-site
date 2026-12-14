# De făcut înainte de lansare (plăți live)

Listă ținută în repo, ca să nu depindă de memoria unei conversații. Bifează `[x]` ce ai terminat.
Ultima actualizare: 14 decembrie 2026.

## 1. Firma și textele legale (blochează tot restul)

- [ ] Înființarea firmei (SRL / PFA). Fără ea nu se pot porni Stripe, Oblio și facturarea.
- [ ] **Termeni** (`public/termeni.html`) și **Confidențialitate** (`public/confidentialitate.html`): pune datele firmei (denumire, CUI, nr. Registrul Comerțului, sediu, e-mail de contact). Operatorul de date trebuie numit cu datele firmei.
- [ ] În termeni, scoate fraza „suntem în faza de testare, nu încasăm plăți” și adaugă partea de abonament:
  - prețuri, perioadă, reînnoire automată, cum se oprește;
  - informațiile cerute de Legea 365/2002 (comerț electronic) și OUG 34/2014 (contracte la distanță, inclusiv dreptul de retragere de 14 zile și când se pierde la conținut digital furnizat imediat, cu acordul clientului);
  - ANPC / SAL / SOL (link-urile obligatorii pentru consumatori).
- [ ] În confidențialitate, adaugă procesatorii care intră la lansare: **Stripe** (plăți), **Oblio** (facturi), **Brevo** sau **Resend** (e-mail). Cloudflare și Anthropic sunt deja trecuți.
- [ ] Discuție cu un contabil: plătitor / neplătitor de TVA la început, `TVA_PROC`, taxarea inversă și cota 0% din facturile făcute în aplicație (XML-ul trece deja validatorul ANAF, dar încadrarea fiscală o hotărăște contabilul).

## 2. E-mail (obligatoriu la lansare)

De ce: fără e-mail configurat, codul gratuit se arată pe ecran. Asta înseamnă că:
- adresa nu e verificată (oricine poate scrie orice e-mail);
- cine își pierde codul nu îl mai poate primi din nou;
- alertele (facturi eșuate) și feedback-ul nu ajung la tine pe e-mail, ci doar în pagina de administrare.

Pași:
- [ ] Cont la Brevo (sau Resend). Adaugă domeniul `adevio.ro` și pune în DNS (Cloudflare) înregistrările SPF, DKIM și DMARC pe care ți le dă serviciul.
- [ ] În Cloudflare → Worker → Settings → Variables and Secrets:
  - `BREVO_API_KEY` (sau `RESEND_API_KEY`), ca **Secret**;
  - `EMAIL_FROM` (ex. `Adevio <contact@adevio.ro>`);
  - `FEEDBACK_TO` (adresa ta, unde vin alertele și feedback-ul).
- [ ] Test: din pagina de administrare, „e-mail de probă”; apoi cere un cod gratuit cu o adresă a ta și verifică să nu ajungă în Spam.
- [ ] Verifică `https://adevio.ro/api/plata/stare`: trebuie `"email":true`.

## 3. Plăți (Stripe)

- [ ] Cont Stripe pe firmă, verificat. Cheile **live** (nu test).
- [ ] Secrete: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.
- [ ] Webhook în Stripe către `https://adevio.ro/api/plata/webhook`, cu evenimentele: `checkout.session.completed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`.
- [ ] În Stripe → Settings → Public details: link la termeni și confidențialitate; apoi `STRIPE_TERMENI=1`.
- [ ] Cupon de lansare -30% (12 luni, max. 100 folosiri), id-ul lui în `STRIPE_COUPON_LANSARE` (gol = fără reducere).
- [ ] `TVA_PROC` după ce hotărăște contabilul.
- [ ] `PLATI_ACTIVE=1` abia la final, după un test cap-coadă: plată cu card real (sumă mică), webhook primit, cod activ, factură emisă, e-mail primit, apoi oprirea abonamentului.

## 4. Facturare (Oblio)

- [ ] Cont Oblio pe firmă. Secrete / variabile: `OBLIO_EMAIL`, `OBLIO_SECRET`, `OBLIO_CIF`, `OBLIO_SERIE`, `OBLIO_TVA_NUME` (vezi în administrare, „tva”).
- [ ] `OBLIO_SPV=1` doar după ce ai legat Oblio de SPV (e-Factura).
- [ ] Test: o factură de probă și verificarea ei în Oblio și în SPV.

## 5. Securitate și limite

- [ ] **Cheia Oblio a clienților:** codul de criptare e gata și publicat (AES-GCM, `oblio.js`). Rămâne de pus secretul `OBLIO_ENC_KEY` în Cloudflare (32 de octeți aleatori, în base64). Fără el, cheile rămân necriptate ca înainte; după ce îl pui, cele vechi se criptează singure la prima folosire. Secretul nu se mai schimbă după aceea: dacă se pierde, clienții trebuie să-și reconecteze Oblio.
- [ ] Planul Cloudflare: pe Free, KV are 1.000 de scrieri și 100.000 de citiri pe zi, iar Worker-ul 100.000 de cereri pe zi. La primii clienți plătitori, trecerea pe **Workers Paid (5 $/lună)** e recomandată. Durable Objects (sincronizarea) merg și pe Free, în limitele planului.
- [ ] Pagina de administrare, „Coduri” / „Conturi”: citește toate codurile din KV la fiecare deschidere. Merge pentru zeci–câteva sute de coduri; peste asta trebuie un index (de refăcut când ajungi acolo).

- [ ] Cu un electrician autorizat ANRE: confirmarea pragurilor din calculatorul electric față de normativul I7 (textul normativului nu e public, așa că am comparat cu IEC 60364-5-52).

## 6. După fiecare publicare

- [ ] `https://adevio.ro/api/plata/stare` și `https://adevio.ro/api/ai/stare` răspund.
- [ ] Aplicația se deschide, sincronizarea merge pe două dispozitive (Durable Object `ContSync`, migrarea `v1`).
- [ ] Cloudflare → Worker → Logs: fără erori noi.

## 7. Curățenie (după 2–4 săptămâni de la publicarea v6.65)

- [ ] Scoate din `worker.js` drumul vechi pentru AI (`prompt` trimis de aplicație), păstrat doar pentru telefoanele care încă au versiunea veche în cache.
- [ ] Șterge din KV copiile vechi `sync:<cod>` (au termen de 30 de zile și dispar singure).

## În așteptare: le pornesc când spui „start”

- [ ] **Audit Hallmark pe adevio.ro** (doar raport, fără modificări). Skill-ul se instalează din nou la începutul sesiunii: `npx skills add nutlope/hallmark -g`, apoi `/hallmark audit public/index.html` (și celelalte pagini). Un eventual `redesign` doar pe o pagină de test, nu direct pe site.
- [ ] **Raport Taste Skill pe adevio.ro** (doar raport, fără modificări), ca să compari cu Hallmark. Se instalează din nou la începutul sesiunii: `npx skills add Leonxlnx/taste-skill -g`. Nu se folosește pe site până la start: se poate porni singur la „restyle / polish / review”. Orice schimbare propusă, doar pe o pagină de test.
- [ ] **Critică Impeccable pe adevio.ro** (doar raport, fără modificări), a treia părere lângă Hallmark și Taste Skill. Se instalează din nou la începutul sesiunii: `npx impeccable install --global --providers=claude --no-hooks -y` (mediul `adevio-site` are voie la impeccable.style), apoi `/impeccable critique public/index.html`. Verificarea automată la fiecare editare (hook-ul) n-am pornit-o; o pornim la start, dacă vrei.
- [ ] **Notă Jury pe adevio.ro** (doar notare și listă de corecturi, fără modificări): notează site-ul live ca un juriu Awwwards (design, utilizare, conținut, viteză, accesibilitate, SEO). Se instalează din nou: `npx skills add juliobsz/skills -g`, apoi `/jury https://adevio.ro`.

## Făcut deja

- [x] Stocarea în aplicație: IndexedDB, cu mesaj clar dacă nu mai e loc (v6.65).
- [x] Sincronizare fără pierderi la salvări simultane (Durable Object).
- [x] Limitele de citiri AI respectate și la cereri simultane; textul pentru AI îl alege serverul.
- [x] Facturi: XML validat la ANAF (CIUS-RO) pentru: normal, scutit 0%, taxare inversă, neplătitor de TVA, persoană fizică, storno.
- [x] Facturi: numărul se ia doar cu sincronizarea confirmată; fără internet apare mesaj și factura nu se emite (fără numere duble pe două dispozitive).
- [x] Fonturi și biblioteci găzduite pe adevio.ro (fără Google Fonts / CDN).
- [x] Texte: „cod gratuit pe e-mail” în loc de „cont gratuit”.
- [x] Calculatoarele verificate (14 decembrie 2026): curenții admisibili IEC 60364-5-52 (tabelele B.52.2 și B.52.4), căderea de tensiune, scara (Blondel), acoperișul, rețetele de beton (fișa Romcim), caloriferele (catalog Purmo, EN 442), debitarea (600 de cazuri aleatoare fără suprapuneri). Corectate: 3% cădere la iluminat, aluminiu doar de la 16 mm², 1,5 mm² doar cu 10 A, gradele IP pentru baie, nota pentru încălzirea în pardoseală.
- [x] Test complet al aplicației (14 decembrie 2026): factură din deviz (totaluri și PDF corecte), încasare parțială cu chitanță, încasare peste rest refuzată, backup și restaurare pe același dispozitiv și pe unul nou, firme multiple (date separate, ștergere completă), PIN (blocare, PIN greșit, „Am uitat PIN-ul”). Corectat: restaurarea unui backup vechi nu mai dă înapoi numerele de facturi/chitanțe și nu mai dublează datele de exemplu (v6.67).
