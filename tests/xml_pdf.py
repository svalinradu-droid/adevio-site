"""Local tests of the public XML converter. Optional PDF_DIR for downloaded samples."""
import os
from pathlib import Path
from shutil import which
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1] / 'public'
origin = 'https://local.test/'
page = 'factura-xml-pdf.html'
example = (root/page).read_text().split('id="xml-exemplu">')[1].split('</script>')[0].strip()
header = example.split('<cac:TaxTotal>')[0].replace('MCE 2026-0418','DEMO 101')

def amount(tag, value, currency='RON'):
    return f'<cbc:{tag} currencyID="{currency}">{value}</cbc:{tag}>'

def category(rate, cat='S', tag='TaxCategory'):
    return f'<cac:{tag}><cbc:ID>{cat}</cbc:ID><cbc:Percent>{rate}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:{tag}>'

def adjustment(value, rate, flag='false', reason='Discount comercial', extra=''):
    return f'''<cac:AllowanceCharge><cbc:ChargeIndicator>{flag}</cbc:ChargeIndicator>
    <cbc:AllowanceChargeReason>{reason}</cbc:AllowanceChargeReason>{extra}
    {amount("Amount",value)}{category(rate) if rate is not None else ""}</cac:AllowanceCharge>'''

def item(n, rate, value=100, extra='', price='', cat='S'):
    return f'''<cac:InvoiceLine><cbc:ID>{n}</cbc:ID><cbc:InvoicedQuantity unitCode="H87">1</cbc:InvoicedQuantity>
    {amount("LineExtensionAmount",value)}{extra}
    <cac:Item><cbc:Name>Produs {n}</cbc:Name>{category(rate,cat,"ClassifiedTaxCategory")}</cac:Item>
    <cac:Price>{price or amount("PriceAmount",value)}</cac:Price></cac:InvoiceLine>'''

def tax(rate, base, vat, cat='S'):
    return '<cac:TaxSubtotal>'+amount('TaxableAmount',base)+amount('TaxAmount',vat)+category(rate,cat)+'</cac:TaxSubtotal>'

def total(vat, parts=''):
    return '<cac:TaxTotal>'+amount('TaxAmount',vat)+parts+'</cac:TaxTotal>'

def sums(lines, base, gross, due, extra=''):
    return ('<cac:LegalMonetaryTotal>'+amount('LineExtensionAmount',lines)+amount('TaxExclusiveAmount',base)
            +amount('TaxInclusiveAmount',gross)+extra+amount('PayableAmount',due)+'</cac:LegalMonetaryTotal>')

discount = adjustment(20,21)
mixed = header+discount+total('27.80',tax(21,80,'16.80')+tax(11,100,11))+sums(200,180,'207.80','207.80',amount('AllowanceTotalAmount',20))+item(1,21)+item(2,11)+'</Invoice>'

def serve(route):
    url=route.request.url.split('?')[0]
    path=(root/url.removeprefix(origin)).resolve()
    if not url.startswith(origin) or not path.is_relative_to(root) or not path.is_file():
        return route.abort()
    route.fulfill(path=path)

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=which('chromium'))
    p=browser.new_page(locale='ro-RO',reduced_motion='reduce')
    p.route('**/*',serve)
    p.goto(origin+page)
    def load(xml):
        p.evaluate("document.querySelector('#foi').replaceChildren()")
        p.locator('#f').set_input_files(dict(name='test.xml',mimeType='application/xml',buffer=xml.encode()))
        return p.locator('#foi .a4').inner_text(timeout=3000)
    def save(name):
        if not os.getenv('PDF_DIR'):return
        with p.expect_download(timeout=15000) as ev:
            p.click('#pdf')
        ev.value.save_as(Path(os.environ['PDF_DIR'])/(name+'.pdf'))
    text=load(mixed)
    save('Reducere')
    assert '32,00 − 4,20 = 27,80 RON' in text and 'rotunjir' not in text.lower()
    assert '207,80 RON' in text and '−20,00' in text and '−4,20*' in text
    assert '16,80' in text and '11,00' in text
    if os.getenv('PDF_DIR'):
        (Path(os.environ['PDF_DIR'])/'Reducere.xml').write_text(mixed)

    # Net price already includes the price adjustment. Line extension is net as well.
    price=amount('PriceAmount',110)+adjustment(10,None,'0','Reducere preț',amount('BaseAmount',120))
    line=adjustment(11,None,'0','Discount linie','<cbc:MultiplierFactorNumeric>10</cbc:MultiplierFactorNumeric>'+amount('BaseAmount',110))
    line+=adjustment(1,None,'1','Ambalaj')
    doc=adjustment(10,21,'1','Transport')+adjustment(5,11,'0','Promoție')
    extra=amount('AllowanceTotalAmount',5)+amount('ChargeTotalAmount',10)+amount('PrepaidAmount',50)+amount('PayableRoundingAmount','-0.05')
    complex_xml=(header+doc+total('33.55',tax(21,110,'23.10')+tax(11,95,'10.45'))+
                 sums(200,205,'238.55','188.50',extra)+item(1,21,100,line,price)+item(2,11)+'</Invoice>')
    out=load(complex_xml)
    for token in ['−10,00','−11,00','10%','Ambalaj','Transport','2,10*','−0,55*','32,00 + 1,55 = 33,55','−50,00','-0,05','188,50 RON']:
        assert token in out, (token,out)
    save('Ajustari')

    # Do not silently use TVA in the reporting currency as invoice VAT.
    fx=mixed.replace('RON','EUR').replace('<cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>',
        '<cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode><cbc:TaxCurrencyCode>RON</cbc:TaxCurrencyCode>')
    fx=fx.replace('<cac:TaxTotal>',total(139,tax(21,500,105))+'<cac:TaxTotal>',1)
    out=load(fx)
    assert 'TVA în RON\t139,00 RON' in out and '27,80 EUR' in out and '207,80 EUR' in out
    # Declared line VAT overrides the product of rate and net amount.
    out=load(header+total('20.99')+sums(100,100,'120.99','120.99')+item(1,21,100,total('20.99'))+'</Invoice>')
    assert '20,99' in out and '21,00*' not in out
    exempt=tax(0,100,0,'AE').replace('<cac:TaxScheme>', '<cbc:TaxExemptionReasonCode>VATEX-EU-AE</cbc:TaxExemptionReasonCode><cbc:TaxExemptionReason>Taxare inversă</cbc:TaxExemptionReason><cac:TaxScheme>')
    out=load(header+total(0,exempt)+sums(100,100,100,100)+item(1,0,100,cat='AE')+'</Invoice>')
    assert 'Taxare inversă' in out and 'VATEX-EU-AE' in out
    out=load(header+total('-21')+sums(-100,-100,-121,-121)+item(1,21,-100)+'</Invoice>')
    assert 'STORNO' in out and '-121,00 RON' in out and '-21,00*' in out
    credit=mixed.replace('Invoice','CreditNote').replace('CreditNotedQuantity','CreditedQuantity').replace('380','381')
    out=load(credit)
    assert 'NOTĂ DE CREDIT' in out and '32,00 − 4,20 = 27,80 RON' in out
    out=load(header+total('0.01',tax(21,'0.04','0.01'))+sums('0.04','0.04','0.05','0.05')+item(1,21,'0.02')+item(2,21,'0.02')+'</Invoice>')
    assert 'rotunjită' in out and '0,05 RON' in out
    out=load(mixed.replace(discount,''))
    assert '27,80' in out and 'rotunj' not in out and '4,20' not in out
    out=load(mixed.replace(total('27.80',tax(21,80,'16.80')+tax(11,100,11)),''))
    assert 'nu precizează TVA totală' in out and '27,80' not in out
    out=load(example)
    assert 'Discount cantitate' in out and '34,25' in out and '499,94' in out
    save('Exemplu')
    out=load(mixed.replace(discount,adjustment(20,None)))
    assert '−20,00' in out and '−4,20' not in out and '27,80' in out and '—' in out
    out=load(mixed.replace(discount,adjustment(20,21,reason='&lt;test&gt; &amp; ofertă')))
    assert '<test> & ofertă' in out and not p.locator('#foi test').count()
    out=load(header+total(21)+sums(100,100,121,121)+item(1,21,100,price=amount('PriceAmount','1.12345678'))+'</Invoice>')
    assert '1,12345678' in out
    p.set_viewport_size(dict(width=360,height=740))
    load(complex_xml)
    assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert p.locator('.adjustments tbody tr').count()==2
    browser.close()
