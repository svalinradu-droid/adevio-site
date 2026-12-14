// Adevio: textele trimise la Claude stau pe server. Aplicația trimite doar ce vrea („sarcina”) și fișierul / textul,
// ca nimeni să nu poată folosi cheia de AI a site-ului pentru altceva. Textele sunt cele din aplicație (public/app/index.html).
const FISA=`Citește această fișă / formular de intervenție (asistență locativă / asigurare) din România (poză sau PDF). Răspunde DOAR cu JSON valid:
{"comanda":"text","data":"YYYY-MM-DD","polita":"text","nume":"text","domiciliu":"text","valoare":număr}
"comanda" = numărul de comandă global (ex. H\\26\\1101\\RO), copiat exact. "data" = data evenimentului. "polita" = numărul poliței, copiat exact. "nume" = numele clientului (asiguratului). "domiciliu" = adresa completă a clientului. "valoare" = valoarea facturată cu TVA, în lei. Câmp ilizibil sau lipsă = null.`;
const BON=`Citește acest bon fiscal sau această factură de la un furnizor de materiale din România (poză sau PDF; dacă are mai multe pagini, ia produsele de pe toate paginile). Răspunde DOAR cu JSON valid:
{"furnizor":"text","cui":"text","nr":"text","data":"YYYY-MM-DD","preturi_cu_tva":true,"total":număr,"linii":[{"denumire":"text","cantitate":număr,"um":"text","pret_unitar":număr,"cota_tva":număr,"sigur":true}]}
Reguli: "denumire" se copiază EXACT cum e scrisă pe document, literă cu literă, fără corecturi, fără completări, fără unificare. "preturi_cu_tva" = true la bonuri fiscale și când prețurile unitare includ TVA; false dacă factura arată prețul unitar fără TVA. "cota_tva" = cota de pe document (21, 11 etc.); dacă lipsește, 21. Ignoră rândurile de total, TVA, rest, plată. Un discount pe un produs se scade din prețul lui. "sigur" = false dacă nu poți citi clar denumirea, cantitatea sau prețul. "total" = totalul de plată de pe document, cu TVA (dacă sunt mai multe documente, suma totalurilor). Valoare ilizibilă = null.`;
const CTR_PDF='Transcrie integral textul acestui contract, exact cum e scris, păstrând titlurile, capitolele, articolele și paragrafele pe rânduri separate. Un paragraf rămâne pe un singur rând. Cuvintele despărțite în silabe la capăt de rând le scrii întregi (ex. „răs-puns” devine „răspuns”); cratimele adevărate (ex. „e-mail”, „într-o”) rămân. Răspunde DOAR cu JSON valid: {"text":"textul complet"}';
const RUB_A=`Mai jos e un contract din România. Înlocuiește în el TOATE datele care se schimbă de la un contract la altul (numele și datele părților, CUI, CNP, adrese, telefoane, IBAN, numărul și data contractului, valori, avans, termene, date calendaristice, denumirea și adresa lucrării, perioade de garanție) cu rubrici între paranteze duble. Folosește, unde se potrivesc, EXACT aceste rubrici: `;
const RUB_B=`, [[Avans]], [[Data începerii]], [[Termen de execuție]], [[Garanție (luni)]], [[Termen de plată (zile)]], [[Reprezentant firma mea]]. Pentru alte date, inventează rubrici scurte în română. Locurile goale de tip „.......” le transformi tot în rubrici. Nu schimba restul textului, nu rezuma, păstrează rândurile. Prestatorul / executantul / vânzătorul e „firma mea”, beneficiarul / clientul e „client”. Răspunde DOAR cu JSON valid: {"text":"contractul cu rubrici"}`;
const curat=v=>String(v||'').replace(/[\[\]\r\n`]/g,'').trim().slice(0,40);
// img: trebuie cel puțin un fișier; max: cât poate scrie modelul în răspuns
export const SARCINI={
 bon:{img:true,max:8000,prompt:()=>BON},
 fisa:{img:true,max:2000,prompt:()=>FISA},
 ctr_pdf:{img:true,max:16000,prompt:()=>CTR_PDF},
 ctr_rubrici:{img:false,max:16000,prompt:b=>{const r=(Array.isArray(b.rubrici)?b.rubrici:[]).slice(0,40).map(curat).filter(Boolean);const t=String(b.text||'').slice(0,60000);if(t.trim().length<20)return null;return RUB_A+r.map(k=>'[['+k+']]').join(', ')+RUB_B+'\n\nCONTRACT:\n'+t}},
};
