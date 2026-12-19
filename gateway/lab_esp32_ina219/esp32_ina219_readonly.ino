/*
 * UrjaLens 2.0 — Read-Only Low-Voltage Lab Sensor Firmware (ESP32 + INA219)
 *
 * ============================================================================
 * SAFETY WARNING — EXTRA-LOW VOLTAGE DC BENCH USE ONLY
 * ============================================================================
 * - Suitable ONLY for low-voltage DC bench loads (recommended <= 12 V DC /
 *   5 V USB load, absolute INA219 bus limit 26 V DC, <= 3.2 A with 0.1 ohm shunt).
 * - NEVER connect an INA219 or ESP32 to 230 V / 415 V AC mains or any
 *   industrial electrical panel.
 * - Strictly READ-ONLY: polls the I2C INA219 sensor and prints NDJSON over
 *   USB Serial. Contains NO Wi-Fi credentials, NO secrets, NO relay/GPIO control.
 * - Measures DC active power only; does NOT measure AC power factor, reactive
 *   power (kvar), or harmonics (THD).
 *
 * Wiring (standard ESP32 DevKit + Adafruit INA219 breakout):
 *   ESP32 3V3   -> INA219 VCC
 *   ESP32 GND   -> INA219 GND  (and common ground with DC bench supply negative)
 *   ESP32 GPIO21 -> INA219 SDA
 *   ESP32 GPIO22 -> INA219 SCL
 *   DC Supply + -> INA219 VIN+
 *   INA219 VIN- -> Low-voltage DC bench load + (e.g., 5V USB resistor / fan / LED)
 *
 * Output schema: urjalens.lab.ina219.v1 (115200 baud, newline-delimited JSON)
 */

#include <Wire.h>
#include <Adafruit_INA219.h>

static const char* DEVICE_ID = "lab-esp32-01";
static const unsigned long SAMPLE_INTERVAL_MS = 1000;
static const float SAFE_MAX_BUS_V = 26.0f;

Adafruit_INA219 ina219;  // Default I2C address 0x40
static unsigned long seq_no = 0;
static unsigned long last_sample_ms = 0;

void setup() {
  Serial.begin(115200);
  while (!Serial) {
    delay(10);
  }
  Wire.begin(21, 22);  // ESP32 default I2C pins (SDA=21, SCL=22)

  if (!ina219.begin()) {
    Serial.println("{\"schema\":\"urjalens.lab.ina219.v1\",\"error\":\"ina219_not_found\"}");
    while (true) {
      delay(5000);
    }
  }
  // 16V / 400mA or 32V / 2A calibration (32V_2A covers 5V-12V bench loads up to 2A safely).
  ina219.setCalibration_32V_2A();
}

void loop() {
  unsigned long now_ms = millis();
  if (now_ms - last_sample_ms < SAMPLE_INTERVAL_MS) {
    delay(20);
    return;
  }
  last_sample_ms = now_ms;

  float bus_v = ina219.getBusVoltage_V();
  float shunt_mv = ina219.getShuntVoltage_mV();
  float current_ma = ina219.getCurrent_mA();
  float power_mw = ina219.getPower_mW();

  bool overflow = isnan(bus_v) || isnan(current_ma) || isnan(power_mw) ||
                  bus_v < 0.0f || bus_v > SAFE_MAX_BUS_V || current_ma < 0.0f;

  Serial.print("{\"schema\":\"urjalens.lab.ina219.v1\",\"device_id\":\"");
  Serial.print(DEVICE_ID);
  Serial.print("\",\"seq\":");
  Serial.print(seq_no++);
  Serial.print(",\"bus_v\":");
  Serial.print(bus_v, 3);
  Serial.print(",\"shunt_mv\":");
  Serial.print(shunt_mv, 3);
  Serial.print(",\"current_ma\":");
  Serial.print(current_ma, 2);
  Serial.print(",\"power_mw\":");
  Serial.print(power_mw, 2);
  Serial.print(",\"overflow\":");
  Serial.print(overflow ? "true" : "false");
  Serial.println("}");
}
