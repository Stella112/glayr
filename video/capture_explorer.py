# Captures real BscScan (BNB Chain testnet) pages for Glayr's live transactions.
import asyncio, sys
from playwright.async_api import async_playwright

TXS = {
    "tx-meet-payment": "0xa65438a264e4c8a67259adbc771c92c134d97d0fdca4719c97b7b4586278f1e0",
    "tx-tusdt-deploy": "0xdf894b2747885617ca71b59f1b104d10196698e3d214ee14d707fc49f880e7f2",
}
TOKEN = "0x02632ada0f804316e9a599ba8514f48888f920f7"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(channel="chrome", headless=True)
        ctx = await b.new_context(viewport={"width": 1600, "height": 1000}, device_scale_factor=1.2, color_scheme="light")
        page = await ctx.new_page()
        targets = [(k, f"https://testnet.bscscan.com/tx/{v}") for k, v in TXS.items()]
        targets.append(("token-tusdt", f"https://testnet.bscscan.com/token/{TOKEN}"))
        for name, url in targets:
            await page.goto(url, wait_until="domcontentloaded", timeout=60000)
            await page.wait_for_timeout(6000)
            title = await page.title()
            await page.screenshot(path=f"assets/{name}.png")
            print(name, "|", title[:90])
        await b.close()

asyncio.run(main())
