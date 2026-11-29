# Cut a clip from a live simulator recording (frames + list.txt timings), flattening the transparent
# glasses display onto black (as the lens is), all-intra so the renderer can seek every frame.
import sys, subprocess, re

name, start, end, out = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), sys.argv[4]
lines = open(f"footage/{name}/list.txt").read().split("\n")
frames, t = [], 0.0
i = 0
while i < len(lines):
    m = re.match(r"file '(.+)'", lines[i])
    if m and i + 1 < len(lines) and lines[i + 1].startswith("duration"):
        d = float(lines[i + 1].split()[1])
        if t + d >= start and t <= end:
            frames.append((m.group(1), min(t + d, end) - max(t, start)))
        t += d
        i += 2
    else:
        i += 1
with open(f"footage/{name}/cut.txt", "w") as f:
    for fn, d in frames:
        f.write(f"file '{fn}'\nduration {max(d, 0.001):.4f}\n")
    f.write(f"file '{frames[-1][0]}'\n")
subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", "color=c=black:s=576x288:r=30",
                "-f", "concat", "-safe", "0", "-i", f"footage/{name}/cut.txt",
                "-filter_complex", "[1:v]fps=30,format=rgba[f];[0:v][f]overlay=shortest=1,format=yuv420p",
                "-c:v", "libx264", "-crf", "14", "-g", "1", out], check=True)
print(out, len(frames), "frames,", round(end - start, 1), "s")
