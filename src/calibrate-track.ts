import * as PoweredUP from "node-poweredup";
import * as readline from "readline";
import * as fs from "fs";
import chroma from "chroma-js";

const SAMPLE_DURATION_MS = 20000; // 20 seconds per mode
const MOTOR_POWER = 50; // 30% power

// Types for sensor data
interface RgbSample {
  red: number;
  green: number;
  blue: number;
}

interface HslSample {
  hue: number; // 0-360 degrees (NaN for achromatic colors)
  saturation: number; // 0-1
  lightness: number; // 0-1
}

interface Stats {
  min: number;
  max: number;
  mean: number;
  stdDev: number;
}

interface Range {
  min: number;
  max: number;
}

interface CalibrationResult {
  description: string;
  timestamp: string;
  sampleCount: number;
  rgb: {
    red: { stats: Stats; range: Range };
    green: { stats: Stats; range: Range };
    blue: { stats: Stats; range: Range };
  };
  hsl: {
    hue: { stats: Stats; range: Range };
    saturation: { stats: Stats; range: Range };
    lightness: { stats: Stats; range: Range };
  };
}

// Storage for samples
const samples: RgbSample[] = [];

function prompt(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

function calculateStats(values: number[]): Stats {
  if (values.length === 0) return { min: 0, max: 0, mean: 0, stdDev: 0 };

  const min = Math.min(...values);
  const max = Math.max(...values);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance =
    values.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) /
    values.length;
  const stdDev = Math.sqrt(variance);

  return { min, max, mean, stdDev };
}

function calculateRange(stats: Stats, stdDevMultiplier = 2): Range {
  // Calculate range as mean +/- (stdDevMultiplier * stdDev)
  // But also respect the observed min/max
  const lowerBound = Math.max(
    stats.min,
    Math.floor(stats.mean - stdDevMultiplier * stats.stdDev)
  );
  const upperBound = Math.min(
    stats.max,
    Math.ceil(stats.mean + stdDevMultiplier * stats.stdDev)
  );

  return { min: lowerBound, max: upperBound };
}

function processResults(): CalibrationResult {
  console.log("\n=== Processing Calibration Results ===\n");

  // Process RGB samples
  const redValues = samples.map((s) => s.red);
  const greenValues = samples.map((s) => s.green);
  const blueValues = samples.map((s) => s.blue);

  const redStats = calculateStats(redValues);
  const greenStats = calculateStats(greenValues);
  const blueStats = calculateStats(blueValues);

  // Convert RGB to HSL using chroma-js
  const hslSamples: HslSample[] = samples.map((s) => {
    const hsl = chroma(s.red, s.green, s.blue).hsl();
    return {
      hue: isNaN(hsl[0]) ? 0 : hsl[0], // Handle achromatic (gray) colors
      saturation: hsl[1],
      lightness: hsl[2],
    };
  });

  // Process HSL values
  const hueValues = hslSamples.map((s) => s.hue);
  const saturationValues = hslSamples.map((s) => s.saturation);
  const lightnessValues = hslSamples.map((s) => s.lightness);

  const hueStats = calculateStats(hueValues);
  const saturationStats = calculateStats(saturationValues);
  const lightnessStats = calculateStats(lightnessValues);

  // Calculate ranges (using 2 standard deviations)
  const calibration: CalibrationResult = {
    description: "Normal track baseline (no tile)",
    timestamp: new Date().toISOString(),
    sampleCount: samples.length,
    rgb: {
      red: {
        stats: redStats,
        range: calculateRange(redStats),
      },
      green: {
        stats: greenStats,
        range: calculateRange(greenStats),
      },
      blue: {
        stats: blueStats,
        range: calculateRange(blueStats),
      },
    },
    hsl: {
      hue: {
        stats: hueStats,
        range: calculateRange(hueStats),
      },
      saturation: {
        stats: saturationStats,
        range: calculateRange(saturationStats),
      },
      lightness: {
        stats: lightnessStats,
        range: calculateRange(lightnessStats),
      },
    },
  };

  // Print summary
  console.log(`Sample Count: ${samples.length}`);

  console.log("\nRGB Ranges (for normal track):");
  console.log(
    `  Red:   ${calibration.rgb.red.range.min} - ${calibration.rgb.red.range.max} (mean: ${redStats.mean.toFixed(2)}, stdDev: ${redStats.stdDev.toFixed(2)})`
  );
  console.log(
    `  Green: ${calibration.rgb.green.range.min} - ${calibration.rgb.green.range.max} (mean: ${greenStats.mean.toFixed(2)}, stdDev: ${greenStats.stdDev.toFixed(2)})`
  );
  console.log(
    `  Blue:  ${calibration.rgb.blue.range.min} - ${calibration.rgb.blue.range.max} (mean: ${blueStats.mean.toFixed(2)}, stdDev: ${blueStats.stdDev.toFixed(2)})`
  );

  console.log("\nHSL Ranges (for normal track):");
  console.log(
    `  Hue:        ${calibration.hsl.hue.range.min.toFixed(2)} - ${calibration.hsl.hue.range.max.toFixed(2)} (mean: ${hueStats.mean.toFixed(2)}, stdDev: ${hueStats.stdDev.toFixed(2)})`
  );
  console.log(
    `  Saturation: ${calibration.hsl.saturation.range.min.toFixed(4)} - ${calibration.hsl.saturation.range.max.toFixed(4)} (mean: ${saturationStats.mean.toFixed(4)}, stdDev: ${saturationStats.stdDev.toFixed(4)})`
  );
  console.log(
    `  Lightness:  ${calibration.hsl.lightness.range.min.toFixed(4)} - ${calibration.hsl.lightness.range.max.toFixed(4)} (mean: ${lightnessStats.mean.toFixed(4)}, stdDev: ${lightnessStats.stdDev.toFixed(4)})`
  );

  // Save to file
  const filename = "calibration-baseline.json";
  fs.writeFileSync(filename, JSON.stringify(calibration, null, 2));
  console.log(`\nCalibration saved to ${filename}`);

  return calibration;
}

async function sampleRgb(
  colorSensor: PoweredUP.DuploTrainBaseColorSensor,
  duration: number
): Promise<void> {
  return new Promise((resolve) => {
    console.log(`\nSampling RGB for ${duration / 1000} seconds...`);

    const startTime = Date.now();
    let sampleCount = 0;

    const handler = (data: RgbSample) => {
      samples.push(data);
      sampleCount++;
      if (sampleCount % 100 === 0) {
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        process.stdout.write(
          `\r  Collected ${sampleCount} samples (${elapsed}s elapsed)`
        );
      }
    };

    colorSensor.on("rgb", handler);

    // Give sensor time to start emitting events after subscribing
    setTimeout(() => {
      setTimeout(() => {
        colorSensor.removeListener("rgb", handler);
        console.log(`\n  Completed: ${sampleCount} samples collected`);
        resolve();
      }, duration);
    }, 500);
  });
}

async function runCalibration(
  hub: PoweredUP.DuploTrainBase,
  motor: PoweredUP.DuploTrainBaseMotor,
  colorSensor: PoweredUP.DuploTrainBaseColorSensor
): Promise<CalibrationResult> {
  console.log("\n=== Starting Calibration Mode ===");
  console.log(
    `The train will run at ${MOTOR_POWER}% power while sampling color sensor values.`
  );
  console.log(`RGB will be sampled for ${SAMPLE_DURATION_MS / 1000} seconds.\n`);

  // Start the motor and keep it running
  console.log(`Starting motor at ${MOTOR_POWER}% power...`);
  await motor.setPower(MOTOR_POWER);

  // Keep sending motor power command every 500ms to maintain motor state
  const motorKeepAlive = setInterval(async () => {
    try {
      await motor.setPower(MOTOR_POWER);
    } catch {
      // Ignore errors if disconnected
    }
  }, 500);

  // Give time for the train to start moving and stabilize
  await hub.sleep(2000);

  try {
    await sampleRgb(colorSensor, SAMPLE_DURATION_MS);
  } finally {
    // Stop the motor keep-alive
    clearInterval(motorKeepAlive);
  }

  // Stop the motor
  console.log("\nStopping motor...");
  await motor.stop();

  // Process and save results
  return processResults();
}

async function main(): Promise<void> {
  console.log("=== LEGO Duplo Tile Calibration - Baseline Mode ===\n");

  await prompt(
    "Please place the Duplo train on a circular track with NO colored tiles.\n" +
      "Make sure the track forms a complete loop so the train can run continuously.\n" +
      "Press ENTER when ready to begin scanning for the train..."
  );

  const poweredUP = new PoweredUP.PoweredUP();

  console.log("\nScanning for Duplo Train...");
  console.log(
    "(Make sure the train is turned on - press the button on the hub)\n"
  );

  poweredUP.on("discover", async (hub) => {
    // Check if this is a Duplo Train Base
    if (hub.type !== PoweredUP.Consts.HubType.DUPLO_TRAIN_BASE) {
      console.log(
        `Found ${hub.name} but it's not a Duplo Train (type: ${hub.type}). Skipping...`
      );
      return;
    }

    console.log(`Discovered Duplo Train: ${hub.name}`);

    // Stop scanning once we find a train
    poweredUP.stop();

    const duploHub = hub as PoweredUP.DuploTrainBase;

    try {
      console.log("Connecting...");
      await duploHub.connect();
      console.log("Connected!\n");

      // Get the motor
      console.log("Waiting for motor...");
      const motor = (await duploHub.waitForDeviceAtPort(
        "MOTOR"
      )) as PoweredUP.DuploTrainBaseMotor;
      console.log("  > motor ready");

      // Get the color sensor
      console.log("Waiting for color sensor...");
      const colorSensor = (await duploHub.waitForDeviceAtPort(
        "COLOR"
      )) as PoweredUP.DuploTrainBaseColorSensor;
      console.log("  > color sensor ready\n");

      // Handle disconnection
      duploHub.on("disconnect", () => {
        console.log("\nTrain disconnected!");
        process.exit(0);
      });

      await prompt(
        "Confirm the train is placed on the track circuit.\n" +
          "Press ENTER to start the motor and begin calibration..."
      );

      // Run calibration
      await runCalibration(duploHub, motor, colorSensor);

      // Disconnect
      console.log("\nDisconnecting...");
      await duploHub.disconnect();
      console.log("Done!");
      process.exit(0);
    } catch (error) {
      console.error("Error during calibration:", error);
      try {
        await duploHub.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      process.exit(1);
    }
  });

  // Start scanning
  poweredUP.scan();
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
