# Captures Glayr's own live pages for the video (no third-party sites).
import asyncio, json
from playwright.async_api import async_playwright

r1 = next(r for r in json.load(open("assets/receipts.json")) if r["id"] == 1)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(channel="chrome", headless=True)
        ctx = await b.new_context(viewport={"width": 1600, "height": 900}, device_scale_factor=1.25, color_scheme="light")
        pg = await ctx.new_page()
        await pg.goto(f"https://glayr.xyz/verify?id=1&sig={r1['sig']}", wait_until="networkidle")
        await pg.wait_for_timeout(1500)
        await pg.screenshot(path="assets/page-verify-receipt1.png")
        print("verify:", (await pg.inner_text(".result"))[:60].replace("\n", " "))
        await pg.goto("https://glayr.xyz/", wait_until="networkidle")
        await pg.wait_for_timeout(4000)
        await pg.screenshot(path="assets/page-site-hero.png")
        await b.close()

asyncio.run(main())
