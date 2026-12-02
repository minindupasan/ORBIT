# ORBIT

ORBIT is a 10-DOF IMU breakout: ICM-45686 accelerometer/gyroscope, MMC5983MA magnetometer and
BMP581 barometer on one I²C bus.

| Folder | What is in it |
| --- | --- |
| [`pcb/`](pcb) | KiCad project (schematic, layout, JLCPCB design rules), project symbol/footprint/3D libraries, BOM, datasheets |
| [`firmware/`](firmware) | STM32F407 Arduino firmware (sensor fusion + altitude Kalman + serial protocol) and the bring-up sketch. |
| [`studio/`](studio) | ORBIT Studio desktop app (Tauri + React): live 3D orientation, data plots, walking odometry, device calibration and the C / C++ / Arduino / Python code builder |
| [`visualizer/`](visualizer) | The original single-page web visualizer (superseded by Studio) |

## Quick start

- **PCB:** open `pcb/ORBIT.kicad_pro` in KiCad 10.
- **Firmware:** see [`firmware/README.md`](firmware/README.md).
- **Studio (browser):** `pnpm --dir studio install && pnpm --dir studio dev`, then open http://localhost:1420 in Chrome or Edge.
- **Studio (desktop):** install Rust (`rustup default stable`), then `pnpm --dir studio tauri dev`.

## License

ORBIT is open source hardware and software, and you are free to build, modify and sell it.

- Hardware (`pcb/`): [CERN-OHL-W-2.0](LICENSES/CERN-OHL-W-2.0.txt)
- Software (`firmware/`, `studio/`, `visualizer/`): [Apache-2.0](LICENSE)
- Documentation: [CC-BY-4.0](LICENSES/CC-BY-4.0.txt)

Details are in [LICENSING.md](LICENSING.md). The ORBIT name and logo are not licensed; see [TRADEMARK.md](TRADEMARK.md).
Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).
