# Licensing

ORBIT is open source hardware and open source software. Each part of the repository has the
license that fits it best. The full texts are in [`LICENSES/`](LICENSES); the SPDX identifier
of each is given below.

| Path | What it is | License |
| --- | --- | --- |
| [`pcb/`](pcb): `ORBIT.kicad_*`, `components/ORBIT.*`, `BOM.md` | Schematic, PCB layout, project symbols, footprints and 3D models, BOM | [CERN-OHL-W-2.0](LICENSES/CERN-OHL-W-2.0.txt) |
| [`firmware/`](firmware) | STM32 firmware and bring-up sketch | [Apache-2.0](LICENSES/Apache-2.0.txt) |
| [`studio/`](studio) | ORBIT Studio desktop app and the C / C++ / Arduino / Python sensor libraries it generates | [Apache-2.0](LICENSES/Apache-2.0.txt) |
| [`visualizer/`](visualizer) | Web visualizer | [Apache-2.0](LICENSES/Apache-2.0.txt) |
| `README.md`, `firmware/**/README.md`, `visualizer/README.md`, other prose | Documentation | [CC-BY-4.0](LICENSES/CC-BY-4.0.txt) |

The root [`LICENSE`](LICENSE) is the Apache-2.0 text, since most of the repository is software.

## What this means in practice

- **You can build, sell and modify ORBIT**, including commercially. You do not need permission or to pay a fee.
- **Hardware (CERN-OHL-W-2.0):** if you distribute or sell boards made from these design files, or a modified
  version, you must keep the copyright notices, state your changes, and make the source files of your
  changes to the covered design available under the same license. You can still combine ORBIT with your own
  designs, and a larger product that merely contains an ORBIT board is not itself covered.
- **Software (Apache-2.0):** keep the license and `NOTICE` file, and mark files you changed. The license
  includes a patent grant from contributors.
- **Documentation (CC-BY-4.0):** reuse freely with attribution.
- **The name and logo are not licensed.** You can say your product is "based on ORBIT" or "compatible with
  ORBIT", but a modified or third-party board must not be sold as "ORBIT". See [`TRADEMARK.md`](TRADEMARK.md).

## Third-party material

- Manufacturer part data (datasheets, vendor symbols, footprints and 3D models for the ICM-45686, MMC5983MA,
  BMP581 and other parts) belongs to its manufacturers and is **not** covered by the licenses above. This
  repository does not redistribute datasheets; download them from the manufacturers.
- npm and Cargo dependencies of ORBIT Studio (React, three.js, Tauri, fonts and others) keep their own
  licenses (MIT, Apache-2.0, OFL and similar), as listed in `studio/pnpm-lock.yaml` and `studio/src-tauri/Cargo.lock`.

This file is a summary, not legal advice. If a statement here conflicts with a license text, the license text wins.
