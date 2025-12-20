import * as PoweredUP from "node-poweredup";
import * as readline from "readline";
import * as fs from "fs";
import chroma from "chroma-js";

const SAMPLE_DURATION_MS = 60000; // 20 seconds per mode
const MOTOR_POWER = 50; // 50% power

// Types for sensor data
interface RgbSample {
  red: number;
  green: number;
  blue: number;
}

interface ReflectSample {
  reflect: number;
}

interface IntensitySample {
  intensity: number;
}

interface HslSample {
  hue: number;
  saturation: number;
  lightness: number;
}

interface Samples {
  rgb: RgbSample[];
  reflect: ReflectSample[];
  intensity: IntensitySample[];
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

interface TileCalibration {
  colorName: string;
  timestamp: string;
  sampleCounts: {
    rgb: number;
    reflect: number;
    intensity: number;
  };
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
  reflect: { stats: Stats; range: Range };
  intensity: { stats: Stats; range: Range };
}

interface TileCalibrationFile {
  description: string;
  lastUpdated: string;
  tiles: TileCalibration[];
}

interface BaselineCalibration {
  description: string;
  timestamp: string;
  sampleCounts: {
    rgb: number;
    reflect: number;
    intensity: number;
  };
  rgb: {
    red: { stats: Stats; range: Range };
    green: { stats: Stats; range: Range };
    blue: { stats: Stats; range: Range };
  };
  hsl?: {
    hue: { stats: Stats; range: Range };
    saturation: { stats: Stats; range: Range };
    lightness: { stats: Stats; range: Range };
  };
  reflect: { stats: Stats; range: Range };
  intensity: { stats: Stats; range: Range };
}

function loadBaselineCalibration(): BaselineCalibration | null {
  const filename = "calibration-baseline.json";
  try {
    if (fs.existsSync(filename)) {
      const data = fs.readFileSync(filename, "utf-8");
      return JSON.parse(data) as BaselineCalibration;
    }
  } catch (error) {
    console.error(`Error loading baseline calibration: ${error}`);
  }
  return null;
}

function isInBaselineRange(reading: RgbSample, baseline: BaselineCalibration): boolean {
  // Convert RGB to HSL for better filtering
  const hsl = chroma(reading.red, reading.green, reading.blue).hsl();
  const saturation = hsl[1];

  // Primary filter: use saturation if baseline HSL is available
  // Gray track has low saturation; colored tiles have high saturation
  if (baseline.hsl) {
    const maxBaselineSaturation = baseline.hsl.saturation.range.max;
    // If saturation is within baseline range, it's likely track
    if (saturation <= maxBaselineSaturation) {
      return true;
    }
    // If saturation is significantly higher than baseline, it's likely a tile
    return false;
  }

  // Fallback to RGB range check if no HSL data
  return (
    reading.red >= baseline.rgb.red.range.min &&
    reading.red <= baseline.rgb.red.range.max &&
    reading.green >= baseline.rgb.green.range.min &&
    reading.green <= baseline.rgb.green.range.max &&
    reading.blue >= baseline.rgb.blue.range.min &&
    reading.blue <= baseline.rgb.blue.range.max
  );
}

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

function createSamples(): Samples {
  return {
    rgb: [],
    reflect: [],
    intensity: [],
  };
}

function processTileResults(colorName: string, samples: Samples): TileCalibration {
  console.log(`\n=== Processing Results for "${colorName}" Tile ===\n`);

  // Process RGB samples
  const redValues = samples.rgb.map((s) => s.red);
  const greenValues = samples.rgb.map((s) => s.green);
  const blueValues = samples.rgb.map((s) => s.blue);

  const redStats = calculateStats(redValues);
  const greenStats = calculateStats(greenValues);
  const blueStats = calculateStats(blueValues);

  // Convert RGB to HSL using chroma-js
  const hslSamples: HslSample[] = samples.rgb.map((s) => {
    const hsl = chroma(s.red, s.green, s.blue).hsl();
    return {
      hue: isNaN(hsl[0]) ? 0 : hsl[0],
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

  // Process reflect samples
  const reflectValues = samples.reflect.map((s) => s.reflect);
  const reflectStats = calculateStats(reflectValues);

  // Process intensity samples
  const intensityValues = samples.intensity.map((s) => s.intensity);
  const intensityStats = calculateStats(intensityValues);

  const tileCalibration: TileCalibration = {
    colorName,
    timestamp: new Date().toISOString(),
    sampleCounts: {
      rgb: samples.rgb.length,
      reflect: samples.reflect.length,
      intensity: samples.intensity.length,
    },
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
    reflect: {
      stats: reflectStats,
      range: calculateRange(reflectStats),
    },
    intensity: {
      stats: intensityStats,
      range: calculateRange(intensityStats),
    },
  };

  // Print summary
  console.log("Sample Counts:");
  console.log(`  RGB: ${samples.rgb.length} samples`);
  console.log(`  Reflect: ${samples.reflect.length} samples`);
  console.log(`  Intensity: ${samples.intensity.length} samples`);

  console.log(`\nRGB Ranges (for "${colorName}" tile):`);
  console.log(
    `  Red:   ${tileCalibration.rgb.red.range.min} - ${tileCalibration.rgb.red.range.max} (mean: ${redStats.mean.toFixed(2)}, stdDev: ${redStats.stdDev.toFixed(2)})`
  );
  console.log(
    `  Green: ${tileCalibration.rgb.green.range.min} - ${tileCalibration.rgb.green.range.max} (mean: ${greenStats.mean.toFixed(2)}, stdDev: ${greenStats.stdDev.toFixed(2)})`
  );
  console.log(
    `  Blue:  ${tileCalibration.rgb.blue.range.min} - ${tileCalibration.rgb.blue.range.max} (mean: ${blueStats.mean.toFixed(2)}, stdDev: ${blueStats.stdDev.toFixed(2)})`
  );

  console.log(`\nHSL Ranges (for "${colorName}" tile):`);
  console.log(
    `  Hue:        ${tileCalibration.hsl.hue.range.min.toFixed(2)} - ${tileCalibration.hsl.hue.range.max.toFixed(2)} (mean: ${hueStats.mean.toFixed(2)}, stdDev: ${hueStats.stdDev.toFixed(2)})`
  );
  console.log(
    `  Saturation: ${tileCalibration.hsl.saturation.range.min.toFixed(4)} - ${tileCalibration.hsl.saturation.range.max.toFixed(4)} (mean: ${saturationStats.mean.toFixed(4)}, stdDev: ${saturationStats.stdDev.toFixed(4)})`
  );
  console.log(
    `  Lightness:  ${tileCalibration.hsl.lightness.range.min.toFixed(4)} - ${tileCalibration.hsl.lightness.range.max.toFixed(4)} (mean: ${lightnessStats.mean.toFixed(4)}, stdDev: ${lightnessStats.stdDev.toFixed(4)})`
  );

  console.log(`\nReflect Range (for "${colorName}" tile):`);
  console.log(
    `  ${tileCalibration.reflect.range.min} - ${tileCalibration.reflect.range.max} (mean: ${reflectStats.mean.toFixed(2)}, stdDev: ${reflectStats.stdDev.toFixed(2)})`
  );

  console.log(`\nIntensity Range (for "${colorName}" tile):`);
  console.log(
    `  ${tileCalibration.intensity.range.min} - ${tileCalibration.intensity.range.max} (mean: ${intensityStats.mean.toFixed(2)}, stdDev: ${intensityStats.stdDev.toFixed(2)})`
  );

  return tileCalibration;
}

async function sampleMode(
  colorSensor: PoweredUP.DuploTrainBaseColorSensor,
  samples: Samples,
  mode: "rgb" | "reflect" | "intensity",
  duration: number,
  baseline: BaselineCalibration | null
): Promise<void> {
  return new Promise((resolve) => {
    console.log(`\nSampling ${mode} mode for ${duration / 1000} seconds...`);

    const startTime = Date.now();
    let sampleCount = 0;
    let filteredCount = 0;

    const handler = (data: RgbSample | ReflectSample | IntensitySample) => {
      // For RGB mode, filter out readings that match baseline track
      if (mode === "rgb" && baseline) {
        if (isInBaselineRange(data as RgbSample, baseline)) {
          filteredCount++;
          return; // Skip this reading - it matches baseline track
        }
      }

      if (mode === "rgb") {
        samples.rgb.push(data as RgbSample);
      } else if (mode === "reflect") {
        samples.reflect.push(data as ReflectSample);
      } else {
        samples.intensity.push(data as IntensitySample);
      }
      sampleCount++;
      if (sampleCount % 50 === 0) {
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        const filterInfo = mode === "rgb" && baseline ? `, filtered ${filteredCount} track` : "";
        process.stdout.write(
          `\r  Collected ${sampleCount} tile samples${filterInfo} (${elapsed}s elapsed)`
        );
      }
    };

    colorSensor.on(mode, handler);

    // Give sensor time to start emitting events after subscribing
    setTimeout(() => {
      setTimeout(() => {
        colorSensor.removeListener(mode, handler);
        const filterInfo = mode === "rgb" && baseline ? ` (filtered ${filteredCount} track readings)` : "";
        console.log(`\n  Completed: ${sampleCount} tile samples collected for ${mode}${filterInfo}`);
        resolve();
      }, duration);
    }, 500);
  });
}

async function sampleTile(
  hub: PoweredUP.DuploTrainBase,
  motor: PoweredUP.DuploTrainBaseMotor,
  colorSensor: PoweredUP.DuploTrainBaseColorSensor,
  colorName: string,
  baseline: BaselineCalibration
): Promise<TileCalibration> {
  console.log(`\n=== Sampling "${colorName}" Tile ===`);
  console.log(
    `The train will run at ${MOTOR_POWER}% power while sampling color sensor values.`
  );
  console.log(
    `Each mode (RGB, reflect, intensity) will be sampled for ${SAMPLE_DURATION_MS / 1000} seconds.`
  );
  console.log(`Track readings will be filtered using baseline calibration.\n`);

  // Create fresh samples for this tile
  const samples = createSamples();

  // Start the motor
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
    // Sample each mode (pass baseline for filtering)
    await sampleMode(colorSensor, samples, "rgb", SAMPLE_DURATION_MS, baseline);
    await sampleMode(colorSensor, samples, "reflect", SAMPLE_DURATION_MS, null);
    await sampleMode(colorSensor, samples, "intensity", SAMPLE_DURATION_MS, null);
  } finally {
    // Stop the motor keep-alive
    clearInterval(motorKeepAlive);
  }

  // Stop the motor
  console.log("\nStopping motor...");
  await motor.stop();

  // Process and return results
  return processTileResults(colorName, samples);
}

function loadExistingCalibrations(filename: string): TileCalibrationFile {
  try {
    if (fs.existsSync(filename)) {
      const data = fs.readFileSync(filename, "utf-8");
      return JSON.parse(data) as TileCalibrationFile;
    }
  } catch {
    console.log("Could not load existing calibrations, starting fresh.");
  }

  return {
    description: "Tile color calibrations",
    lastUpdated: new Date().toISOString(),
    tiles: [],
  };
}

function saveCalibrations(filename: string, calibrations: TileCalibrationFile): void {
  calibrations.lastUpdated = new Date().toISOString();
  fs.writeFileSync(filename, JSON.stringify(calibrations, null, 2));
  console.log(`\nCalibrations saved to ${filename}`);
}

async function runTileDetection(
  hub: PoweredUP.DuploTrainBase,
  motor: PoweredUP.DuploTrainBaseMotor,
  colorSensor: PoweredUP.DuploTrainBaseColorSensor,
  baseline: BaselineCalibration
): Promise<void> {
  const filename = "calibration-tiles.json";
  const calibrations = loadExistingCalibrations(filename);

  if (calibrations.tiles.length > 0) {
    console.log(`\nLoaded ${calibrations.tiles.length} existing tile calibration(s):`);
    calibrations.tiles.forEach((tile) => {
      console.log(`  - ${tile.colorName}`);
    });
  }

  let continueLoop = true;

  while (continueLoop) {
    console.log("\n" + "=".repeat(50));
    const colorName = await prompt(
      "\nEnter the color name for the tile (or 'quit' to exit): "
    );

    if (colorName.toLowerCase() === "quit" || colorName.toLowerCase() === "q") {
      continueLoop = false;
      continue;
    }

    if (!colorName.trim()) {
      console.log("Please enter a valid color name.");
      continue;
    }

    // Check if this color already exists
    const existingIndex = calibrations.tiles.findIndex(
      (t) => t.colorName.toLowerCase() === colorName.toLowerCase()
    );

    if (existingIndex >= 0) {
      const overwrite = await prompt(
        `A calibration for "${colorName}" already exists. Overwrite? (y/n): `
      );
      if (overwrite.toLowerCase() !== "y") {
        console.log("Skipping this tile.");
        continue;
      }
    }

    await prompt(
      `\nPlace ONE "${colorName}" tile on the circular track.\n` +
        "Make sure the track forms a complete loop.\n" +
        "Press ENTER when ready to begin sampling..."
    );

    // Sample the tile
    const tileCalibration = await sampleTile(hub, motor, colorSensor, colorName, baseline);

    // Add or update the calibration
    if (existingIndex >= 0) {
      calibrations.tiles[existingIndex] = tileCalibration;
      console.log(`\nUpdated calibration for "${colorName}".`);
    } else {
      calibrations.tiles.push(tileCalibration);
      console.log(`\nAdded calibration for "${colorName}".`);
    }

    // Save after each tile
    saveCalibrations(filename, calibrations);

    console.log(`\nTotal tiles calibrated: ${calibrations.tiles.length}`);
  }

  console.log("\n=== Tile Detection Complete ===");
  console.log(`Total tiles calibrated: ${calibrations.tiles.length}`);
  calibrations.tiles.forEach((tile) => {
    console.log(`  - ${tile.colorName}`);
  });
}

async function main(): Promise<void> {
  console.log("=== LEGO Duplo Tile Detection - Tile Calibration Mode ===\n");

  // Load baseline calibration first - required for filtering track readings
  const baseline = loadBaselineCalibration();
  if (!baseline) {
    console.error("Error: No baseline calibration found.");
    console.error("Please run 'npm run calibrate:track' first to create calibration-baseline.json");
    process.exit(1);
  }
  console.log("Loaded baseline calibration for filtering track readings.");
  console.log(`  Track RGB ranges: R[${baseline.rgb.red.range.min}-${baseline.rgb.red.range.max}], G[${baseline.rgb.green.range.min}-${baseline.rgb.green.range.max}], B[${baseline.rgb.blue.range.min}-${baseline.rgb.blue.range.max}]`);
  if (baseline.hsl) {
    console.log(`  Track HSL ranges: H[${baseline.hsl.hue.range.min.toFixed(1)}-${baseline.hsl.hue.range.max.toFixed(1)}], S[${baseline.hsl.saturation.range.min.toFixed(3)}-${baseline.hsl.saturation.range.max.toFixed(3)}], L[${baseline.hsl.lightness.range.min.toFixed(3)}-${baseline.hsl.lightness.range.max.toFixed(3)}]`);
    console.log(`  Using saturation-based filtering (max baseline saturation: ${baseline.hsl.saturation.range.max.toFixed(4)})`);
  } else {
    console.log("  Warning: No HSL data in baseline. Re-run 'npm run calibrate:track' for better filtering.");
  }

  await prompt(
    "\nThis mode will help you calibrate specific colored tiles.\n" +
      "You will be prompted to enter a color name and place a tile on the track.\n" +
      "Track readings will be automatically filtered out during sampling.\n" +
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
          "Press ENTER to continue to tile calibration..."
      );

      // Run tile detection loop
      await runTileDetection(duploHub, motor, colorSensor, baseline);

      // Disconnect
      console.log("\nDisconnecting...");
      await duploHub.disconnect();
      console.log("Done!");
      process.exit(0);
    } catch (error) {
      console.error("Error during tile detection:", error);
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
