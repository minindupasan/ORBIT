/*
 * ORBIT library configuration — default build.
 * ORBIT Studio's Code Builder generates this file from your choices; you can
 * also edit it by hand. Every value has a safe default.
 */
#ifndef ORBIT_CONFIG_H
#define ORBIT_CONFIG_H

/* ---- constants (do not edit) ---------------------------------------- */
#define ORBIT_FUSION_NONE          0
#define ORBIT_FUSION_COMPLEMENTARY 1
#define ORBIT_FUSION_MAHONY        2
#define ORBIT_FUSION_MADGWICK      3
#define ORBIT_ALT_NONE   0
#define ORBIT_ALT_BARO   1
#define ORBIT_ALT_KALMAN 2

/* ---- sensors --------------------------------------------------------- */
#ifndef ORBIT_USE_ICM45686
#define ORBIT_USE_ICM45686   1          /* 6-axis IMU                        */
#endif
#ifndef ORBIT_USE_MMC5983MA
#define ORBIT_USE_MMC5983MA  1          /* magnetometer                      */
#endif
#ifndef ORBIT_USE_BMP581
#define ORBIT_USE_BMP581     1          /* barometer                         */
#endif

#define ORBIT_ICM_ADDR 0x68
#define ORBIT_MMC_ADDR 0x30
#define ORBIT_BMP_ADDR 0x46

/* IMU: accel FS 0=±32g 1=±16g 2=±8g 3=±4g 4=±2g
        gyro  FS 0=±4000 1=±2000 2=±1000 3=±500 4=±250 5=±125 dps
        ODR   6=1600 7=800 8=400 9=200 10=100 Hz                         */
#define ORBIT_ICM_ACCEL_FS 2
#define ORBIT_ICM_GYRO_FS  1
#define ORBIT_ICM_ODR      8
#define ORBIT_IMU_RATE_HZ  200          /* how often orbit_update() samples  */

/* Mag: bandwidth 0=100Hz(8ms) 1=200Hz(4ms) 2=400Hz 3=800Hz                 */
#define ORBIT_MMC_BANDWIDTH 1
#define ORBIT_MMC_RATE_HZ   50

/* Baro: OSR code 0=x1 .. 7=x128, IIR 0=off .. 7, ODR code 0x14 = 25 Hz       */
#define ORBIT_BMP_OSR_P 3
#define ORBIT_BMP_OSR_T 1
#define ORBIT_BMP_IIR   2
#define ORBIT_BMP_ODR   0x14
#define ORBIT_BARO_RATE_HZ 25

/* Axis maps: sensor axis → board axis, ±1..3 (ORBIT breakout layout)        */
#define ORBIT_ICM_AXIS_MAP { -2, 1, 3 }
#define ORBIT_MMC_AXIS_MAP { 1, 2, 3 }

/* ---- filtering (Hz, 0 = off) ----------------------------------------- */
#define ORBIT_ACCEL_LPF_HZ 0
#define ORBIT_GYRO_LPF_HZ  0
#define ORBIT_MAG_LPF_HZ   0
#define ORBIT_BARO_LPF_HZ  2.0f

/* ---- orientation ----------------------------------------------------- */
#define ORBIT_FUSION         ORBIT_FUSION_MADGWICK
#define ORBIT_FUSION_GAIN    0.08f      /* Madgwick beta / Mahony Kp / complementary */
#define ORBIT_FUSION_GAIN_I  0.0f       /* Mahony Ki                          */
#define ORBIT_FUSION_USE_MAG 1          /* 9-DOF (absolute heading)           */
#define ORBIT_MAG_FIELD_UT   0.0f       /* local |B|; >0 rejects disturbed samples */

/* ---- calibration ----------------------------------------------------- */
#define ORBIT_GYRO_CAL   1              /* average bias at start-up           */
#define ORBIT_GYRO_TRACK 1              /* follow slow drift while still      */
#define ORBIT_MAG_HARD_IRON { 0.0f, 0.0f, 0.0f }
#define ORBIT_MAG_SOFT_IRON { 1.0f, 1.0f, 1.0f }

/* ---- altitude & odometry --------------------------------------------- */
#define ORBIT_ALTITUDE      ORBIT_ALT_KALMAN
#define ORBIT_SEA_LEVEL_PA  101325.0f
#define ORBIT_PDR           1           /* step counter + walking odometry    */
#define ORBIT_PDR_STRIDE_K  0.45f       /* Weinberg constant, tune per person */

#endif /* ORBIT_CONFIG_H */
