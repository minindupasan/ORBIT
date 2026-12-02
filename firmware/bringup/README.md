# 10DOF IMU breakout — bring-up procedure

The reference designators below come from the **schematic/PCB**. They are not the same as
the provisional ones in `BOM.md`:

| Ref | Part | Ref | Part |
|---|---|---|---|
| U1 | BMP581 (baro, 0x46) | C1–C4, C7 | 100 nF decoupling |
| U2 | ICM-45686 (accel/gyro, 0x68) | C8 | 1 µF LDO input |
| U3 | TPS7A20 3.3 V LDO | C9 | 1 µF LDO output (3V3 probe point) |
| U4 | MMC5983MA (mag, 0x30) | C6 | 22 µF MMC5983MA CAP (SET/RESET) |
| Q1 / Q2 | BSS138 SDA / SCL level shift | R1 / R5 | 10 k sensor-side SDA / SCL pull-ups |
| JP1 | host pull-up jumper (bridged) | R3 / R4 | 10 k host-side SDA / SCL pull-ups |

J1, silkscreen order: **VCC · GND · SCL · SDA · INT**. There is no 3V3 pin on the header,
so measure 3V3 across **C9** or at **U3 pin 5**.

Do the steps in order. Don't apply power until steps 1 and 2 pass.

---

## 1. Visual inspection (magnifier or microscope)

- [ ] U3 (SOT-23-5), Q1, Q2 (SOT-23): correct orientation and all leads wetted.
- [ ] U1, U2, U4 (LGA): pin‑1 marks match the silkscreen, and each part sits flat and
      centred. You can't see LGA joints, so look for the part being tilted or for solder
      balls squeezed out at the edges.
- [ ] No tombstoned 0402s, and C6 (0805) is soldered on both ends.
- [ ] JP1 is still bridged.
- [ ] J1 header joints are shiny with no bridges between adjacent pins.
- [ ] Flux cleaned off with IPA and a brush. **Do not ultrasonic-clean** the board, because
      it can damage the MEMS parts. Keep liquid out of the BMP581 port hole.

## 2. Unpowered resistance checks (multimeter)

| Probe | Expect | If wrong |
|---|---|---|
| VCC ↔ GND | climbs as C8 charges, then ≫ 10 kΩ | < 100 Ω → short: check U3, C8, J1 |
| 3V3 (C9) ↔ GND | climbs, then ≫ 10 kΩ | < 100 Ω → short under a sensor or decoupling cap |
| SDA ↔ VCC | ≈ 10 kΩ (R3) | open → JP1 cut or R3 missing |
| SCL ↔ VCC | ≈ 10 kΩ (R4) | open → JP1 cut or R4 missing |
| SDA ↔ SCL | ≈ 20 kΩ (R3+R4) | ~0 Ω → bridge between the lines |
| SDA, SCL, INT ↔ GND | high (≫ 10 kΩ) | low → bridge to GND |

## 3. First power-up (board alone, nothing on SDA/SCL)

1. If you have a bench supply, set it to **3.3 V with a 50 mA current limit**. Otherwise
   use the STM32 board's 3V3 pin. Connect only VCC and GND.
2. Current: on this revision (no LED) the sensors power up asleep, so expect **well under
   1 mA**. If it draws more than about 5 mA with nothing else connected, **power off**:
   something is shorted or a part is reversed.
3. **3V3 across C9**: 3.25–3.35 V from a 5 V supply, about 3.2–3.3 V from 3.3 V (the LDO
   is in dropout).
4. After 30 s, touch-test U1–U4 and U3. Nothing should be warm.

## 4. Firmware test on the STM32F4VE

### Wiring

| Breakout J1 | STM32F4VE |
|---|---|
| VCC | 3V3 |
| GND | GND |
| SCL | **PB6** (I2C1_SCL) |
| SDA | **PB7** (I2C1_SDA) |
| INT | **PA1** |

On the black F407VE board, PB6/PB7 are also routed to the NRF24 socket, so keep that
socket empty. To use other pins, edit `I2C_SDA_PIN` / `I2C_SCL_PIN` / `INT_PIN` at the top
of the sketch.

### Arduino setup (one-time)

1. Arduino IDE → *Settings* → *Additional boards manager URLs*: add
   `https://github.com/stm32duino/BoardManagerFiles/raw/main/package_stmicroelectronics_index.json`
2. *Boards Manager* → install **STM32 MCU based boards** (STMicroelectronics).
3. Install **STM32CubeProgrammer** from st.com. Arduino uses it to flash over DFU.

### Board settings (Tools menu)

- Board: **Generic STM32F4 series**
- Board part number: **Black F407VE** (or *Generic F407VETx* if your board isn't the black one)
- **USB support: CDC (generic 'Serial' supersede U(S)ART)**. Without this, `Serial`
  goes to a UART instead of the USB‑C port.
- **Upload method: STM32CubeProgrammer (DFU)**

### Flash over USB‑C (DFU)

1. Plug in USB‑C.
2. Put the board in the ROM bootloader: **BOOT0 = 1** (hold the BOOT0 button or move the
   jumper), press and release **RESET**, then release BOOT0. macOS now shows *STM32
   BOOTLOADER* (USB ID 0483:df11).
3. Open `firmware/bringup/imu_bringup/imu_bringup.ino` and click **Upload**.
4. Set **BOOT0 back to 0** and press **RESET**. The board now enumerates as a USB serial
   port.
**Without STM32CubeProgrammer (command line, uses `dfu-util`):** do step 2 above, then run
these from the repo's `firmware/bringup/` folder, then do step 4.

```bash
arduino-cli compile -b "STMicroelectronics:stm32:GenF4:pnum=BLACK_F407VE,usb=CDCgen" --output-dir build imu_bringup
```

```bash
dfu-util -a 0 -s 0x08000000:leave -D build/imu_bringup.ino.bin
```

5. Select that port and open the Serial Monitor at **115200**. The sketch waits up to 15 s
   for the monitor to open. Send **`r`** at any time to re-run the tests.

Lay the breakout **flat, component side up, still, and away from magnets, speakers and
steel** while it runs.

### Expected output

```
[I2C bus idle levels]      SDA/SCL idle high
[I2C scan]                 found 0x30 MMC5983MA, 0x46 BMP581, 0x68 ICM-45686
[ICM-45686]                WHO_AM_I 0xE9, |accel| ≈ 1.00 g, az ≈ +1 g, gyro < 5 dps, INT toggles
[MMC5983MA]                Product ID 0x30, |field| 0.25–0.65 G
[BMP581]                   CHIP_ID 0x50, NVM ready, ~local air pressure (≈1013 hPa at sea level)
RESULT: PASS
```

After the summary, the sketch prints live lines like `ax:0.012 ay:-0.004 az:1.001 gx:...`.
Close the monitor and open **Tools → Serial Plotter** to graph them.

## 5. Functional checks (watch the live stream)

| Do this | Expect |
|---|---|
| Flip the board upside down | `az` goes from +1 to −1 g |
| Stand it on each edge | ±1 g moves to `ax` / `ay` |
| Rotate it quickly about each axis | matching `gx/gy/gz` spike, back to ~0 when still |
| Rotate it flat on the table through 360° | `mx`/`my` trace a sine/cosine, total stays roughly constant |
| Bring a small magnet close | `m*` jumps by ≫ 1 G (may saturate) |
| Lift the board ~1 m | `hPa` drops ≈ 0.12 |
| Hold a finger on the BMP581 | `T` rises slowly |

## 6. Troubleshooting

| Symptom | Likely cause | Check / fix |
|---|---|---|
| SDA or SCL stuck LOW | bridge to GND, sensor pin bridged, no VCC | step 2 resistances; inspect Q1/Q2 |
| Scan finds nothing | SDA/SCL swapped, no 3V3, Q1/Q2 wrong way round | swap wires; measure C9; Q1/Q2 gate = 3V3 |
| ICM at **0x69** instead of 0x68 | U2 pin 1 (AP_AD0) open | reflow U2 |
| BMP at **0x47** instead of 0x46 | U1 pin 5 (SDO) open | reflow U1 |
| One sensor missing | open LGA joint on power, SCL, SDA or CS pin | reflow that part with flux and hot air |
| ICM: one axis ≈ 0 or \|accel\| far from 1 g | bad LGA joint or package stress | reflow U2 |
| ICM: large gyro bias at rest | board moving, or stress from uneven solder | re-test on a stable surface; reflow U2 |
| MMC: \|field\| ≈ 0 | SET/RESET not firing | C6 (22 µF) and U4 pin 10 (CAP) |
| MMC: \|field\| ≫ 1 G | magnet or steel nearby (bench vice, screwdriver, speaker) | move away and re-run (`r`) |
| BMP: NVM error, or pressure stuck at reset value | bad joint on VDD/VDDIO, or damaged by flux/cleaning | reflow U1; check C7 |
| INT never goes high | U2 pin 4 (INT1) open, or J1 INT not wired | continuity U2 pin 4 → J1 pin 5 → PA1 |
| No USB serial port after flashing | USB support not set to CDC, or BOOT0 still 1 | fix the Tools settings, set BOOT0 = 0, reset |
