"""Teste UI izolate. Rulează din rădăcina proiectului cu python tests/adevio_ui.py."""
import mimetypes
import sys
import traceback
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

PUBLIC = Path(__file__).resolve().parents[1] / "public"
ORIGIN = "https://adevio.test"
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
    if req.method != "GET" or url.netloc != "adevio.test" or url.path.startswith("/api/"):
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


def main():
    failed = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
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
