# Telegram Web driver for the demo recording.
# Opens a visible, phone-shaped Chrome window on web.telegram.org (the user logs in with the QR code) and records the page
# itself as video (Playwright record_video: page content only, never the rest of the screen).
# Commands arrive as JSON lines in video/tg_cmd.jsonl so other processes can drive it:
#   {"op":"open_bot"}            open the @Glayrbot chat
#   {"op":"send","text":"/arm"}  type a message into the open chat and press Enter (only the bot chat is used)
#   {"op":"shot","path":"..."}   screenshot of the page
#   {"op":"mark","label":"..."}  timestamp marker for the edit
#   {"op":"stop"}                close (finalises the video)
import asyncio, json, os, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.abspath(__file__))
CMD = os.path.join(ROOT, "tg_cmd.jsonl")
LOG = os.path.join(ROOT, "footage", "tg.log")
PROFILE = os.path.join(ROOT, ".tgprofile")  # local, git-ignored; deleted after recording
BOT = "Glayrbot"


def log(msg: str):
    line = f"{time.time():.3f} {msg}"
    print(line, flush=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(line + "\n")


async def main():
    os.makedirs(os.path.join(ROOT, "footage", "tg"), exist_ok=True)
    open(CMD, "w").close()
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(
            PROFILE,
            channel="chrome",
            headless=False,
            viewport={"width": 460, "height": 860},
            record_video_dir=os.path.join(ROOT, "footage", "tg"),
            record_video_size={"width": 460, "height": 860},
            args=["--window-size=480,960"],
        )
        page = ctx.pages[0] if ctx.pages else await ctx.new_page()
        await page.goto("https://web.telegram.org/a/", wait_until="domcontentloaded")
        log("opened web.telegram.org — waiting for QR login")
        seen = 0
        while True:
            await asyncio.sleep(0.4)
            lines = open(CMD, encoding="utf-8").read().splitlines()
            for raw in lines[seen:]:
                seen += 1
                if not raw.strip():
                    continue
                c = json.loads(raw)
                op = c.get("op")
                try:
                    if op == "open_bot":
                        search = page.locator("#telegram-search-input")
                        await search.click()
                        await search.fill(BOT)
                        await page.wait_for_timeout(2500)
                        # "Chats and Contacts" result: the last element whose text is exactly "Glayr"
                        await page.get_by_text("Glayr", exact=True).last.click()
                        await page.wait_for_timeout(2500)
                        log("open_bot")
                    elif op == "click_text":
                        loc = page.get_by_text(c["text"], exact=c.get("exact", True))
                        await (loc.last if c.get("last") else loc.first).click()
                        log(f"click_text {c['text']}")
                    elif op == "key":
                        await page.keyboard.press(c["key"])
                        log(f"key {c['key']}")
                    elif op == "wait":
                        await page.wait_for_timeout(int(c.get("ms", 1000)))
                    elif op == "send":
                        box = page.locator("#editable-message-text")
                        await box.click()
                        await box.type(c["text"], delay=45)
                        await page.keyboard.press("Enter")
                        log(f"send {c['text']}")
                    elif op == "shot":
                        await page.screenshot(path=c["path"])
                        log(f"shot {c['path']}")
                    elif op == "mark":
                        log(f"mark {c.get('label','')}")
                    elif op == "stop":
                        log("stop")
                        video = page.video
                        await ctx.close()
                        if video:
                            log(f"video {await video.path()}")
                        return
                except Exception as e:  # keep the session alive
                    log(f"error {op}: {e}")


asyncio.run(main())
