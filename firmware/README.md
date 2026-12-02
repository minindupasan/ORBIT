# ORBIT firmware

Firmware for the ORBIT 10-DOF IMU breakout (ICM-45686 + MMC5983MA + BMP581), running on an
STM32F407 (Black F407VE) with the Arduino STM32duino core.

| Folder | What it does |
| --- | --- |
| [`orbit/`](orbit) | Main firmware: 200 Hz IMU, SET/RESET magnetometer, BMP581, Madgwick AHRS with magnetic-disturbance rejection, barometer + accelerometer altitude Kalman filter, compass calibration saved to flash, and the line-based serial protocol that ORBIT Studio reads |
| [`bringup/`](bringup) | Bring-up sketch and step-by-step guide for checking a freshly assembled board |

## Wiring

| ORBIT J1 | STM32F407 |
| --- | --- |
| VCC | 3V3 |
| GND | GND |
| SCL | PB6 |
| SDA | PB7 |

## Build and flash

```bash
arduino-cli compile -b "STMicroelectronics:stm32:GenF4:pnum=BLACK_F407VE,usb=CDCgen" --output-dir build orbit
```

Put the board in DFU mode (BOOT0 = 1, press reset), then:

```bash
dfu-util -a 0 -s 0x08000000:leave -D build/orbit.ino.bin
```

## Serial protocol

One `\n`-terminated line per message over USB CDC:

```
D,t_ms,qw,qx,qy,qz,ax,ay,az,gx,gy,gz,mx,my,mz,hPa,baroC,imuC,alt,vz,status
```

Lines starting with `#` are replies and events. Send `help` for the command list. Full field and
status-bit descriptions are at the top of [`orbit/orbit.ino`](orbit/orbit.ino).
