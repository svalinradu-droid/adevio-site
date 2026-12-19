"""Teste UI izolate. Rulează din rădăcina proiectului cu python tests/adevio_ui.py."""
import mimetypes
import sys
import traceback
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

PUBLIC = Path(__file__).resolve().parents[1] / "public"
ORIGIN = "https://adevio-ui-test.workers.dev"
SCREENS = {"desktop": (1440, 900), "mobil": (390, 844)}


def asset(path):
    file = (PUBLIC / unquote(path).lstrip("/")).resolve()
    if not file.is_relative_to(PUBLIC):
        return None
    if file.is_dir():
        file = file / "index.html"
    elif not file.suffix:
        file = file.with_suffix(".html")
    file = file.resolve()
    return file if file.is_relative_to(PUBLIC) and file.is_file() else None


def local(route):
    # Nicio cerere din pagină nu este trimisă în rețea, nici măcar pentru analytics.
    req = route.request
    url = urlsplit(req.url)
    if req.method != "GET" or url.netloc != "adevio-ui-test.workers.dev" or url.path.startswith("/api/"):
        return route.abort("blockedbyclient")
    file = asset(url.path)
    if not file:
        return route.fulfill(status=404, body="Resursă locală indisponibilă")
    route.fulfill(path=file, content_type=mimetypes.guess_type(file)[0] or "application/octet-stream")


def check(browser, device, width, height):
    mobile = device == "mobil"
    ctx = browser.new_context(viewport={"width": width, "height": height},
                              is_mobile=mobile, has_touch=mobile, locale="ro-RO",
                              service_workers="block")
    ctx.route("**/*", local)
    ctx.route_web_socket("**/*", lambda ws: ws.close())
    page = ctx.new_page()
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    page.on("response", lambda r: errors.append(f"{r.status} {urlsplit(r.url).path}")
            if r.status >= 400 and r.request.resource_type in {"document", "script", "stylesheet"} else None)
    try:
        page.goto(ORIGIN + "/")
        expect(page.locator("h1").first).to_be_visible()
        expect(page.locator('#wl input[name="tel"]')).to_be_visible()
        page.locator('#wl a[href="/proba"]').click()
        expect(page.get_by_role("heading", name="Cod gratuit Adevio")).to_be_visible()
        email = page.locator('form input[type="email"]')
        expect(email).to_be_visible()
        email.fill("adresa-invalida")
        if email.evaluate("el => el.checkValidity()"):
            raise AssertionError("Formularul acceptă o adresă invalidă")
        email.fill("test@example.invalid")
        if not email.evaluate("el => el.checkValidity()"):
            raise AssertionError("O adresă cu format valid a fost respinsă")
        page.locator("#switch").click()
        expect(page.get_by_role("heading", name="Recuperează codul gratuit")).to_be_visible()
        expect(page.get_by_role("button", name="Retrimite codul")).to_be_enabled()
        print(f"{device} OK · cod gratuit, validare locală, recuperare", flush=True)

        page.goto(ORIGIN + "/")
        page.locator('a[href="/app/"]:visible').first.click()
        expect(page.get_by_role("heading", name="Acasă", exact=True)).to_be_visible()
        for route, title in [("clienti", "Clienți"), ("lucrari", "Lucrări"), ("devize", "Devize"),
                             ("oferte", "Deviz / Ofertă"), ("setari", "Contul meu"), ("acasa", "Acasă")]:
            page.goto(f"{ORIGIN}/app/#{route}")
            expect(page.get_by_role("heading", name=title, exact=True).first).to_be_visible()
            print(f"{device} OK · {title}", flush=True)
        if errors:
            raise AssertionError(errors)
    except Exception:
        Path("test-results").mkdir(exist_ok=True)
        page.screenshot(path=f"test-results/{device}.png", timeout=5000)
        print(f"{device} · {page.url} · {errors}", file=sys.stderr)
        raise
    finally:
        ctx.close()


def flows(browser, engine):
    # Domeniul .workers.dev activează același flux de licență. Toate răspunsurile sunt locale.
    ctx = browser.new_context(**({"viewport":{"width":390,"height":844},
                                "is_mobile":True,"has_touch":True} if engine == "webkit" else {}),
                              locale="ro-RO", service_workers="block")
    ctx.route_web_socket("**/*", lambda ws: ws.close())
    calls = []
    state = {"mode":"ok"}
    def intercept(route):
        req = route.request
        url = urlsplit(req.url)
        if url.netloc != "adevio-ui-test.workers.dev":
            return route.abort("blockedbyclient")
        if not url.path.startswith("/api/"):
            return local(route)
        if url.path == "/api/plata/stare":
            return route.fulfill(json={"activ":False,"proba":True,"configurat":{"email":True}})
        if url.path == "/api/proba":
            payload = req.post_data_json
            calls.append(("proba",payload.get("mod","nou")))
            if payload.get("mod") == "recuperare":
                return route.fulfill(status=202,json={"ok":True})
            return route.fulfill(json={"ok":True,"trimis":True})
        if url.path == "/api/licenta":
            calls.append(("licenta",req.post_data_json["code"]))
            if state["mode"] == "offline":
                return route.abort("internetdisconnected")
            if state["mode"] == "503":
                return route.fulfill(status=503,json={"error":"indisponibil"})
            if state["mode"] == "invalid":
                return route.fulfill(status=401,json={"ok":False,"motiv":"cod"})
            return route.fulfill(json={"ok":True,"plan":"gratuit","citiri":{}})
        if url.path == "/api/anunta":
            calls.append(("anunta","POST"))
            return route.fulfill(json={"ok":True})
        return route.fulfill(status=404,json={"error":"offline-test"})

    ctx.route("**/*",intercept)
    page = ctx.new_page()
    page.set_default_timeout(7000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    loc = page.locator
    try:
        page.goto(ORIGIN + "/")
        loc('#wl input[name=nume]').fill("Test")
        loc('#wl input[name=tel]').fill("........")
        loc('#wl button[type=submit]').click()
        expect(loc("#wlmsg")).to_contain_text("cifre")
        assert ("anunta","POST") not in calls
        loc('#wl input[name=tel]').fill("0721 234 567")
        loc('#wl button[type=submit]').click()
        expect(loc("#wlmsg")).to_contain_text("Mulțumim")

        page.goto(ORIGIN + "/proba?recuperare=1")
        loc('#f input[type=email]').fill("demo@example.invalid")
        loc('#f button[type=submit]').click()
        expect(loc("#done")).to_be_visible()
        assert ("proba","recuperare") in calls
        loc("#done a.b").click()
        expect(loc("#lic-in")).to_be_visible()
        expect(loc("#lic-in")).to_be_focused()
        expect(loc("#hb [role=dialog]")).to_have_count(0)
        # Depășim întârzierea ferestrei automate, inclusiv pe un profil nou.
        page.wait_for_timeout(1750)
        expect(loc("#modal.on")).to_have_count(0)
        print(engine,"OK · înscriere, recuperare, intrare fără întreruperi",flush=True)
        loc("#lic-in").fill("FUNDAL")
        loc('#abon [data-a="cont-form"]').click()
        loc("#cn-email").fill("demo@example.invalid")
        loc('[data-a="cont-nou"]').click()
        field = loc("#lic-dialog")
        expect(field).to_be_visible()
        assert ("proba","nou") in calls
        field.fill("adv-test-test-test")
        for mode,notice in [("offline","Nu am putut verifica"),("503","Nu am putut verifica"),
                            ("invalid","Cod greșit"),("ok","Cod activat")]:
            state["mode"]=mode
            before=len(calls)
            loc('#mbox [data-a="lic-act"]').click()
            expect(loc("#toast")).to_contain_text(notice)
            assert calls[before:] == [("licenta","ADV-TEST-TEST-TEST")], calls
            if mode != "ok":
                expect(field).to_have_value("adv-test-test-test")
                expect(field).to_be_editable()
        expect(loc("#modal.on")).to_have_count(0)
        expect(loc("#abon")).to_contain_text("Gratuit")
        print(engine,"OK · activare din fereastră, offline, 503, 401 și reîncercare",flush=True)
        page.goto(ORIGIN+"/app/?activare=1#calorifer")
        expect(loc("#mc-form")).to_be_visible()
        page.add_locator_handler(loc("#hb .hok"),lambda: loc("#hb .hok").click())
        loc('[data-mc="tip"]').select_option("al")
        loc('[data-mc="L"]').fill("4")
        loc('[data-mc="l"]').fill("3,5")
        for src,number,detail in [("g75",11,"105 W"),("pc45",36,"18 + 18"),("g55",21,"11 + 10")]:
            loc('[data-mc="src"]').select_option(src)
            row=loc('#mc-res tr').filter(has_text="Calorifer din aluminiu")
            expect(row.locator('td.n')).to_have_text(str(number))
            expect(row).to_contain_text(detail)
        expect(loc('#mc-res table').last.locator('tbody tr')).to_have_count(3)
        loc('[data-a="mc-luc"]').click()
        choice=loc('#mbox button[data-m]:not([data-m="x"])').first
        job=choice.get_attribute("data-m")
        choice.click()
        expect(loc("#toast")).to_contain_text("Adăugat în deviz")
        page.goto(ORIGIN+"/app/?activare=1#lucrari")
        expect(loc('[data-a="open-luc"]').first).to_be_visible()
        loc(f'[data-a="open-luc"][data-i="{job}"]').first.click()
        loc('[data-a="lt"][data-k="deviz"]').click()
        radiator = loc('div.ln').filter(has=loc('input[data-f^="deviz.manual"][value*="Calorifer din aluminiu"]')).last
        expect(radiator.locator('input[data-f$=".cant"]')).to_have_value("21")
        print(engine,"OK · calorifer 11/36/21, împărțire 11+10 și deviz 21",flush=True)
        assert not errors,errors
    except Exception:
        Path("test-results").mkdir(exist_ok=True)
        page.screenshot(path=f"test-results/flux-{engine}.png",timeout=5000)
        print("Erori JS",errors,"ajutor:",loc("#hb").all_inner_texts(),file=sys.stderr)
        raise
    finally:
        ctx.close()


def main():
    failed = []
    with sync_playwright() as pw:
        engine = sys.argv[1] if len(sys.argv)>1 else "chromium"
        browser = getattr(pw, engine).launch()
        try:
            try:
                flows(browser,engine)
            except Exception:
                traceback.print_exc()
                failed.append("flux-"+engine)
            for device, size in SCREENS.items():
                try:
                    check(browser, device, *size)
                except Exception:
                    traceback.print_exc()
                    failed.append(device)
        finally:
            browser.close()
    if failed:
        raise SystemExit("Verificări eșuate pe " + ", ".join(failed))


if __name__ == "__main__":
    main()
