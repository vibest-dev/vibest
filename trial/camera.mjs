// camera.mjs <device> <frame>: a camera for the emulator that shows the gray 640x480 picture in <frame>, ten times a second.
import childProcess from "node:child_process"
import fs from "node:fs"

const [device, frame] = process.argv.slice(2)
fs.writeFileSync(frame, Buffer.alloc(640 * 480, 128))
const format = "-f rawvideo -pix_fmt gray -s 640x480 -r 10 -i - -pix_fmt yuyv422 -f v4l2".split(" ")
const { stdin } = childProcess.spawn("ffmpeg", ["-loglevel", "error", ...format, device], {
  stdio: ["pipe", "inherit", "inherit"],
})
setInterval(() => stdin.write(fs.readFileSync(frame)), 100)
