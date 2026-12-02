# 10DOF IMU Breakout — Final BOM (I²C only)

Rev A · 2026-09-25 · All LCSC part numbers verified on lcsc.com.
Designators are provisional until the schematic is drawn.

## Active components

| Ref | Qty | Part | Description | Package | LCSC |
|---|---|---|---|---|---|
| U1 | 1 | ICM-45686 | 6-axis IMU (accel + gyro) | LGA-14 2.5×3 mm | C22459454 |
| U2 | 1 | MMC5983MA | 3-axis magnetometer | LGA-16 3×3 mm | C404329 |
| U3 | 1 | BMP581 | Barometric pressure sensor | LGA-10 2×2 mm | C5362283 |
| U4 | 1 | TPS7A2033PDBVR | 3.3 V 300 mA low-noise LDO | SOT-23-5 | C2862740 |
| Q1, Q2 | 2 | BSS138LT1G (onsemi) | N-MOSFET, I²C level shifter (SDA, SCL) | SOT-23 | C82045 |
| D1 | 1 | KT-0603R | Red power LED | 0603 | C2286 |

## Passives

| Ref | Qty | Value | Purpose | Package | LCSC |
|---|---|---|---|---|---|
| C1 | 1 | 1 µF 25 V X7R | LDO input (TPS7A20: CIN 1 µF) | 0603 | C29936 |
| C2 | 1 | 1 µF 25 V X7R | LDO output (TPS7A20: COUT ≥ 1 µF) | 0603 | C29936 |
| C3, C4 | 2 | 100 nF 16 V X7R | ICM-45686 VDD, VDDIO (datasheet Table 11: 0.1 µF X7R each) | 0402 | C1525 |
| C5 | 1 | 1 µF 25 V X7R | MMC5983MA VDD/VDDIO (datasheet typical circuit) | 0603 | C29936 |
| C6 | 1 | 22 µF 25 V X5R | MMC5983MA CAP pin, SET/RESET (min 10 µF low ESR; 22 µF keeps ≥10 µF after DC-bias derating) | 0805 | C45783 |
| C7, C8 | 2 | 100 nF 16 V X7R | BMP581 VDD, VDDIO | 0402 | C1525 |
| R1, R2 | 2 | 10 kΩ 1% | I²C pull-ups, 3.3 V sensor side (always fitted; ICM-45686 Fig. 9 example value) | 0402 | C25744 |
| R3, R4 | 2 | 10 kΩ 1% | I²C pull-ups, host side to VIN (disconnectable via JP1) | 0402 | C25744 |
| R5 | 1 | 1 kΩ 1% | LED current limit (~1.4 mA) | 0402 | C11702 |

Total output capacitance on 3V3 ≈ 1 + 0.4 + 1 + 22 µF ≈ 25 µF (TPS7A20 allows 1–200 µF).

## Connectors & jumpers

| Ref | Qty | Part | Description | LCSC |
|---|---|---|---|---|
| J1 | 1 | 1×6 2.54 mm pin header | VIN · 3V3 · GND · SCL · SDA · INT — shipped loose | — |
| J2 | 1 | SM04B-SRSS-TB | JST-SH 4-pin Qwiic/STEMMA QT, host side of level shifter | C160404 |
| JP1 | 1 | 3-pad solder jumper, bridged | Host-side I²C pull-ups (cut when chaining several boards) | PCB only |
| JP2 | 1 | 3-pad solder jumper, default GND | ICM-45686 AP_AD0: 0x68 (GND) / 0x69 (3V3) | PCB only |
| JP3 | 1 | 3-pad solder jumper, default GND | BMP581 SDO: 0x46 (GND) / 0x47 (3V3) — must not float | PCB only |
| JP4 | 1 | 2-pad solder jumper, bridged | Power LED disable | PCB only |

## I²C map (single bus, 400 kHz max — limited by MMC5983MA)

| Device | Address (default / alt) |
|---|---|
| ICM-45686 | 0x68 / 0x69 |
| MMC5983MA | 0x30 (fixed) |
| BMP581 | 0x46 / 0x47 |

## Pin-strapping decisions

- All CS pins tied to 3V3 → I²C mode (ICM AP_CS, MMC SPI_CS, BMP CSB — BMP581 §6.2.3 requires CSB = VDDIO).
- VDD = VDDIO = 3V3 on every sensor (MMC5983MA requires 2.8–3.6 V, which sets the rail).
- ICM-45686 INT1 → J1 "INT". MMC SPI_SDO not connected.
- BMP581 INT → GND and left disabled in firmware (BMP581 §6.2 recommendation).
- ICM-45686 pins 2, 3, 7, 10, 11 (RESV/AUX1) and 9 (INT2/FSYNC) → No Connect (KiCad NC flag, pads kept, no traces).
  Datasheet permits NC for all six; their internal pulls default to enabled, which is correct when NC, so no firmware change.
  Same pins are RESV/NC-safe on ICM-42670-P, keeping the footprint compatible.
- TPS7A20 EN tied to VIN.

## Deliberately left out

- **SPI** — dropped; I²C only.
- **Reverse-polarity protection** — a Schottky diode would drop ~0.3 V and break 3.3 V input. Documented instead.
- **Extra VIN bulk cap** — not needed per TPS7A20 datasheet.

## Electrical ratings for the product listing

- VIN: 3.3–5.5 V (TPS7A20 absolute limit 6.0 V). At VIN = 3.3 V the LDO runs in dropout, giving ~3.2–3.3 V to the sensors, which is fine.
- I²C / Qwiic logic: follows VIN (3.3 V or 5 V) through the BSS138 shifter.
- INT output: 3.3 V push-pull, not level-shifted. Marginal on 5 V AVR (VIH = 3.0 V); use a 3.3 V MCU or treat it as optional.
- Current: ~3–4 mA typical, ~10 mA worst case (including LED and pull-ups).
