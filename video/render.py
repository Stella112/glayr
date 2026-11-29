# Renders comp/index.html frame by frame (deterministic __seek), then muxes the voice-over and a soft music bed.
import asyncio, json, os, subprocess, sys, shutil
from playwright.async_api import async_playwright

FPS = 30
ROOT = os.path.dirname(os.path.abspath(__file__))
FR = os.path.join(ROOT, "frames")
PREVIEW = "--preview" in sys.argv  # a few stills only
ONLY = next((a.split("=")[1] for a in sys.argv if a.startswith("--only=")), None)  # re-render one scene's frames


async def main():
    durs = json.load(open(os.path.join(ROOT, "assets", "vo-durations.json")))
    script = json.load(open(os.path.join(ROOT, "script.json"), encoding="utf-8"))["scenes"]
    tx = json.load(open(os.path.join(ROOT, "assets", "tx-meet.json")))
    if not ONLY:
        shutil.rmtree(FR, ignore_errors=True)
        os.makedirs(FR)
    async with async_playwright() as p:
        b = await p.chromium.launch(channel="chrome", args=["--autoplay-policy=no-user-gesture-required", "--allow-file-access-from-files"])
        pg = await b.new_page(viewport={"width": 1920, "height": 1080})
        await pg.goto("file:///" + os.path.join(ROOT, "comp", "index.html").replace("\\", "/"))
        await pg.wait_for_load_state("networkidle")
        await pg.evaluate("document.fonts.ready")
        await pg.evaluate(f"window.__tx = {json.dumps(tx)}")
        info = await pg.evaluate(f"window.__setup({json.dumps(durs)}, {json.dumps(script)})")
        total = info["total"]
        json.dump(info, open(os.path.join(ROOT, "frames", "timeline.json"), "w"), indent=1)
        await pg.evaluate("Promise.all([...document.querySelectorAll('video')].map(v => v.readyState >= 2 ? 1 : new Promise(r => v.addEventListener('loadeddata', r, {once: true}))))")
        if PREVIEW:
            times = [s["start"] + s["dur"] * 0.6 for s in info["scenes"]]
            for i, t in enumerate(times):
                await pg.evaluate(f"window.__seek({t})")
                await pg.screenshot(path=os.path.join(FR, f"preview-{i:02d}-{info['scenes'][i]['id']}.jpg"), type="jpeg", quality=80)
            print("preview stills:", len(times), "total", round(total, 1), "s")
            await b.close()
            return
        n = int(total * FPS)
        rng = range(n)
        if ONLY:
            sc = next(x for x in info["scenes"] if x["id"] == ONLY)
            rng = range(max(0, int((sc["start"] - 0.5) * FPS)), min(n, int((sc["start"] + sc["dur"] + 0.6) * FPS)))
            print("re-rendering", ONLY, "frames", rng.start, "to", rng.stop)
        for i in rng:
            await pg.evaluate(f"window.__seek({i / FPS})")
            await pg.screenshot(path=os.path.join(FR, f"f{i:05d}.jpg"), type="jpeg", quality=90)
            if i % 300 == 0:
                print(f"frame {i}/{n}", flush=True)
        await b.close()
    # voice-over track placed at each scene start
    inputs, filt = [], []
    for k, s in enumerate(info["scenes"]):
        inputs += ["-i", os.path.join(ROOT, "assets", f"vo-{s['id']}.mp3")]
        ms = int(s["start"] * 1000)
        filt.append(f"[{k}:a]adelay={ms}|{ms}[v{k}]")
    nvo = len(info["scenes"])
    mix = "".join(f"[v{k}]" for k in range(nvo))
    # soft music bed: two detuned sine chords, slow tremolo, low level, fade in/out
    music = (f"sine=f=110:d={total},volume=0.5[m1];sine=f=164.8:d={total},volume=0.35[m2];sine=f=220.5:d={total},volume=0.25[m3];"
             f"[m1][m2][m3]amix=inputs=3,tremolo=f=0.18:d=0.5,lowpass=f=900,volume=0.06,afade=t=in:d=2,afade=t=out:st={total-3}:d=3[mus]")
    filt_s = ";".join(filt) + f";{mix}amix=inputs={nvo}:normalize=0,volume=1.0[vo];{music};[vo][mus]amix=inputs=2:normalize=0,alimiter=limit=0.95[a]"
    out = os.path.join(ROOT, "glayr-demo.mp4")
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-framerate", str(FPS), "-i", os.path.join(FR, "f%05d.jpg")]
    cmd += inputs
    # shift audio input indexes by 1 (video is input 0)
    filt_s = filt_s
    for k in range(nvo - 1, -1, -1):
        filt_s = filt_s.replace(f"[{k}:a]", f"[{k+1}:a]")
    cmd += ["-filter_complex", filt_s, "-map", "0:v", "-map", "[a]", "-c:v", "libx264", "-preset", "medium", "-crf", "18",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", out]
    subprocess.run(cmd, check=True)
    print("wrote", out, round(total, 1), "s")


asyncio.run(main())
