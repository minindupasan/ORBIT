# ORBIT visualizer

Open `index.html` in **Chrome or Edge**, either by double-clicking it or by serving it:
`python3 -m http.server 8000` in this folder, then go to http://localhost:8000. Click
**Connect** and pick the STM32 USB serial port. **Demo** simulates the board, so you can
try the page without hardware.

- `board.js` is the board's 3D model (`board.glb`), generated from the KiCad PCB and
  embedded as base64 so the page also works from `file://`. To regenerate it after a PCB
  change, run this from the repo root:
  `/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli pcb export glb -f --subst-models --include-tracks --include-pads --include-zones --include-silkscreen --include-soldermask -o visualizer/board.glb pcb/10DOF-IMU.kicad_pcb`,
  then re-run the base64 step to rebuild `board.js`.
- three.js is loaded from the jsDelivr CDN, so the first load needs internet access.
- Firmware lives in `../firmware/orbit` (protocol documented at the top of `orbit.ino`).
