"""ORBIT 10-DOF sensor library (CPython 3.7+ and MicroPython).

    from orbit import Orbit
    from orbit.bus import SMBusBus          # or MicroPythonBus(machine.I2C(...))
    imu = Orbit(SMBusBus(1))
    imu.begin()
    while True:
        if imu.update() & Orbit.NEW_IMU:
            print(imu.data.roll, imu.data.pitch, imu.data.heading)
"""
from .core import Orbit, Data

__version__ = "1.0.0"
__all__ = ["Orbit", "Data"]
