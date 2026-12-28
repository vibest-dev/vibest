# Proof: the phone comes in with vibest environment invite

Never merged into main. The scripts here build the app of this commit, start a computer with a scripted agent and walk
through the app as a person would. They run on machines that are thrown away only. A link, a code or a token is never
printed: the logs are public.

- `proof.mjs android|iphone direct|relay` lets the phone app in with `vibest environment invite` and does with it what the
  pull request promises. What the app did is read from its pages (Maestro) and from `vibest environment ls`. Rows go to
  `$OUT/proof.jsonl`, pictures to `$OUT/pictures`. The way "relay" takes UDP away from the app.
- `camera.mjs` holds the QR code, as the terminal drew it, before the camera of the emulator.
- `old.sh` lets the released 0.0.8 and this vibest let each other in.
- `world.sh`, `programs.sh` and `model.mjs` make the computer: a project, one agent and a scripted model.
