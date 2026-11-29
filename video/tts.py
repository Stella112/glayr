# Voice-over: one MP3 per scene with edge-tts (en-US-AndrewMultilingualNeural), plus measured durations.
import asyncio, json, subprocess
import edge_tts

S = json.load(open("script.json", encoding="utf-8"))

async def main():
    out = {}
    for sc in S["scenes"]:
        path = f"assets/vo-{sc['id']}.mp3"
        for attempt in range(10):  # the Multilingual voice fails intermittently: retry
            try:
                await edge_tts.Communicate(sc["vo"], S["voice"], rate=S["rate"]).save(path)
                break
            except edge_tts.exceptions.NoAudioReceived:
                await asyncio.sleep(2 + attempt)
        else:
            raise SystemExit(f"voice failed for {sc['id']}")
        d = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                                           "-of", "csv=p=0", path]).decode().strip())
        out[sc["id"]] = round(d, 3)
        print(f"{sc['id']:10s} {d:6.2f}s  {len(sc['vo'].split())} words")
    json.dump(out, open("assets/vo-durations.json", "w"), indent=1)
    print("total voice", round(sum(out.values()), 1), "s")

asyncio.run(main())
