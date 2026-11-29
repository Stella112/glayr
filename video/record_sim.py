# Live recording of the Even Hub simulator's glasses display, via its automation port (GET /api/screenshot/glasses).
# Writes frames + a timeline, then an exact-timing MP4 (each frame lasts until the next one arrived).
import sys, time, os, json, subprocess, urllib.request

name, seconds = sys.argv[1], float(sys.argv[2])
out = f"footage/{name}"
os.makedirs(out, exist_ok=True)
t0 = time.time(); i = 0; times = []
while time.time() - t0 < seconds:
    try:
        data = urllib.request.urlopen("http://127.0.0.1:9898/api/screenshot/glasses", timeout=5).read()
    except Exception as e:
        time.sleep(0.2); continue
    p = f"{out}/f{i:05d}.png"
    open(p, "wb").write(data); times.append(time.time() - t0); i += 1
times.append(time.time() - t0)
with open(f"{out}/list.txt", "w") as f:
    for k in range(i):
        f.write(f"file 'f{k:05d}.png'\nduration {times[k+1]-times[k]:.4f}\n")
    f.write(f"file 'f{i-1:05d}.png'\n")
subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", f"{out}/list.txt",
                "-vf", "fps=30,format=yuv420p", "-c:v", "libx264", "-crf", "16", f"footage/{name}.mp4"], check=True)
json.dump({"frames": i, "seconds": round(times[-1], 2), "fps": round(i / times[-1], 1)}, open(f"footage/{name}.json", "w"))
print(name, i, "frames in", round(times[-1], 1), "s =", round(i / times[-1], 1), "fps")
