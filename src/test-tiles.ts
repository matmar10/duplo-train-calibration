import * as PoweredUP from "node-poweredup";
import * as readline from "readline";
import * as fs from "fs";
import chroma from "chroma-js";

const MOTOR_POWER = 50; // 50% power
const TEST_TIMEOUT_MS = 180000; // 180 seconds max

// Types for calibration data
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
  hsl?: {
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

interface RgbReading {
  red: number;
  green: number;
  blue: number;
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

function loadTileCalibrations(): TileCalibrationFile | null {
  const filename = "calibration-tiles.json";
  try {
    if (fs.existsSync(filename)) {
      const data = fs.readFileSync(filename, "utf-8");
      return JSON.parse(data) as TileCalibrationFile;
    }
  } catch (error) {
    console.error(`Error loading tile calibrations: ${error}`);
  }
  return null;
}

function isInRange(value: number, range: Range): boolean {
  return value >= range.min && value <= range.max;
}

function isBaselineTrack(reading: RgbReading, baseline: BaselineCalibration): boolean {
  // Convert RGB to HSL for better detection
  const hsl = chroma(reading.red, reading.green, reading.blue).hsl();
  const saturation = hsl[1];

  // Primary filter: use saturation if baseline HSL is available
  // Gray track has low saturation; colored tiles have high saturation
  if (baseline.hsl) {
    const maxBaselineSaturation = baseline.hsl.saturation.range.max;
    // If saturation is within baseline range, it's track
    return saturation <= maxBaselineSaturation;
  }

  // Fallback to RGB range check if no HSL data
  return (
    isInRange(reading.red, baseline.rgb.red.range) &&
    isInRange(reading.green, baseline.rgb.green.range) &&
    isInRange(reading.blue, baseline.rgb.blue.range)
  );
}

function detectTile(
  reading: RgbReading,
  tiles: TileCalibration[]
): TileCalibration | null {
  // Convert RGB to HSL for better detection
  const hsl = chroma(reading.red, reading.green, reading.blue).hsl();
  const hue = isNaN(hsl[0]) ? 0 : hsl[0];
  const saturation = hsl[1];
  const lightness = hsl[2];

  for (const tile of tiles) {
    // Use HSL if available (preferred)
    if (tile.hsl) {
      // Check saturation first (must be colored, not gray)
      if (!isInRange(saturation, tile.hsl.saturation.range)) {
        continue;
      }
      // Check hue (the actual color)
      if (!isInRange(hue, tile.hsl.hue.range)) {
        continue;
      }
      // Check lightness
      if (!isInRange(lightness, tile.hsl.lightness.range)) {
        continue;
      }
      return tile;
    }

    // Fallback to RGB range check if no HSL data
    if (
      isInRange(reading.red, tile.rgb.red.range) &&
      isInRange(reading.green, tile.rgb.green.range) &&
      isInRange(reading.blue, tile.rgb.blue.range)
    ) {
      return tile;
    }
  }
  return null;
}

function formatTime(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${minutes}:${secs.toString().padStart(2, "0")}`;
}

async function runTest(
  hub: PoweredUP.DuploTrainBase,
  motor: PoweredUP.DuploTrainBaseMotor,
  colorSensor: PoweredUP.DuploTrainBaseColorSensor,
  expectedPattern: string[],
  requiredMatches: number,
  baseline: BaselineCalibration,
  tiles: TileCalibration[]
): Promise<boolean> {
  console.log("\n=== Starting Tile Test Mode ===");
  console.log(`Expected pattern: ${expectedPattern.join(" -> ")}`);
  console.log(`Required matches: ${requiredMatches}`);
  console.log(`Timeout: ${TEST_TIMEOUT_MS / 1000} seconds`);
  console.log(`Motor power: ${MOTOR_POWER}%\n`);

  let currentPattern: string[] = [];
  let matchCount = 0;
  let lastDetection: string | null = null;
  const startTime = Date.now();

  // Start the motor
  console.log("Starting motor...");
  await motor.setPower(MOTOR_POWER);

  // Keep sending motor power command every 500ms to maintain motor state
  const motorKeepAlive = setInterval(async () => {
    try {
      await motor.setPower(MOTOR_POWER);
    } catch {
      // Ignore errors if disconnected
    }
  }, 500);

  await hub.sleep(1000);

  return new Promise((resolve) => {
    const handler = (reading: RgbReading) => {
      const elapsed = Date.now() - startTime;
      const timeStr = formatTime(elapsed);

      // Check if it's baseline track
      if (isBaselineTrack(reading, baseline)) {
        if (lastDetection !== "track") {
          console.log(`[${timeStr}] TRACK detected (R:${reading.red} G:${reading.green} B:${reading.blue})`);
          lastDetection = "track";
        }
        return;
      }

      // Check if it matches a tile
      const detectedTile = detectTile(reading, tiles);
      if (detectedTile) {
        if (lastDetection !== detectedTile.colorName) {
          console.log(
            `[${timeStr}] TILE "${detectedTile.colorName}" detected (R:${reading.red} G:${reading.green} B:${reading.blue})`
          );
          lastDetection = detectedTile.colorName;

          // Add to current pattern (only if different from last tile)
          if (
            currentPattern.length === 0 ||
            currentPattern[currentPattern.length - 1] !== detectedTile.colorName
          ) {
            currentPattern.push(detectedTile.colorName);
            console.log(`  Current pattern: ${currentPattern.join(" -> ")}`);

            // Check if current pattern matches expected pattern
            if (currentPattern.length === expectedPattern.length) {
              const matches = expectedPattern.every(
                (color, i) => color.toLowerCase() === currentPattern[i].toLowerCase()
              );
              if (matches) {
                matchCount++;
                console.log(`\n  *** PATTERN MATCHED! (${matchCount}/${requiredMatches}) ***\n`);

                // Reset current pattern for next match
                currentPattern = [];

                // Check if we've reached required matches
                if (matchCount >= requiredMatches) {
                  cleanup(true);
                }
              } else {
                // Pattern didn't match, reset
                console.log(`  Pattern mismatch, resetting...`);
                currentPattern = [];
              }
            }
          }
        }
      } else {
        // Unknown reading
        if (lastDetection !== "unknown") {
          console.log(
            `[${timeStr}] UNKNOWN (R:${reading.red} G:${reading.green} B:${reading.blue})`
          );
          lastDetection = "unknown";
        }
      }
    };

    const cleanup = async (success: boolean) => {
      clearInterval(motorKeepAlive);
      clearTimeout(timeoutId);
      colorSensor.removeListener("rgb", handler);

      console.log("\nStopping motor...");
      await motor.stop();

      const elapsed = Date.now() - startTime;
      console.log(`\n=== Test Complete ===`);
      console.log(`Duration: ${formatTime(elapsed)}`);
      console.log(`Expected: ${expectedPattern.join(" -> ")} x${requiredMatches}`);
      console.log(`Matches: ${matchCount}/${requiredMatches}`);
      console.log(`Result: ${success ? "SUCCESS - All patterns matched!" : "FAILED - Not enough matches"}`);

      resolve(success);
    };

    // Set up timeout
    const timeoutId = setTimeout(() => {
      console.log("\n  Timeout reached!");
      cleanup(false);
    }, TEST_TIMEOUT_MS);

    // Start listening for color sensor events
    colorSensor.on("rgb", handler);

    console.log("Listening for tiles...\n");
  });
}

async function main(): Promise<void> {
  console.log("=== LEGO Duplo Tile Test Mode ===\n");

  // Load calibration data
  const baseline = loadBaselineCalibration();
  if (!baseline) {
    console.error("Error: No baseline calibration found.");
    console.error("Please run 'npm run calibrate' first to create calibration-baseline.json");
    process.exit(1);
  }
  console.log("Loaded baseline calibration.");

  const tileData = loadTileCalibrations();
  if (!tileData || tileData.tiles.length === 0) {
    console.error("Error: No tile calibrations found.");
    console.error("Please run 'npm run calibrate-tiles' first to create calibration-tiles.json");
    process.exit(1);
  }
  console.log(`Loaded ${tileData.tiles.length} tile calibration(s):`);
  tileData.tiles.forEach((tile) => {
    console.log(`  - ${tile.colorName}`);
  });

  // Get expected pattern from user
  const patternInput = await prompt(
    "\nEnter the expected tile colors in order (comma-separated).\n" +
      "Example: red, blue, green\n" +
      "Pattern: "
  );

  const expectedPattern = patternInput
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);

  if (expectedPattern.length === 0) {
    console.error("Error: No colors entered.");
    process.exit(1);
  }

  // Validate that all colors have calibration data
  const missingColors = expectedPattern.filter(
    (color) => !tileData.tiles.some((t) => t.colorName.toLowerCase() === color)
  );
  if (missingColors.length > 0) {
    console.error(`Error: No calibration data for: ${missingColors.join(", ")}`);
    console.error("Available colors:", tileData.tiles.map((t) => t.colorName).join(", "));
    process.exit(1);
  }

  // Get required number of matches
  const matchCountInput = await prompt(
    "\nHow many times should the pattern be matched?\n" +
      "Count: "
  );

  const requiredMatches = parseInt(matchCountInput, 10);
  if (isNaN(requiredMatches) || requiredMatches < 1) {
    console.error("Error: Please enter a valid positive number.");
    process.exit(1);
  }

  console.log(`\nExpected pattern: ${expectedPattern.join(" -> ")} x${requiredMatches}`);

  await prompt(
    "\nPlace the train on the track with the tiles in the expected order.\n" +
      "Press ENTER when ready to begin..."
  );

  const poweredUP = new PoweredUP.PoweredUP();

  console.log("\nScanning for Duplo Train...");
  console.log(
    "(Make sure the train is turned on - press the button on the hub)\n"
  );

  poweredUP.on("discover", async (hub) => {
    if (hub.type !== PoweredUP.Consts.HubType.DUPLO_TRAIN_BASE) {
      console.log(
        `Found ${hub.name} but it's not a Duplo Train (type: ${hub.type}). Skipping...`
      );
      return;
    }

    console.log(`Discovered Duplo Train: ${hub.name}`);
    poweredUP.stop();

    const duploHub = hub as PoweredUP.DuploTrainBase;

    try {
      console.log("Connecting...");
      await duploHub.connect();
      console.log("Connected!\n");

      console.log("Waiting for motor...");
      const motor = (await duploHub.waitForDeviceAtPort(
        "MOTOR"
      )) as PoweredUP.DuploTrainBaseMotor;
      console.log("  > motor ready");

      console.log("Waiting for color sensor...");
      const colorSensor = (await duploHub.waitForDeviceAtPort(
        "COLOR"
      )) as PoweredUP.DuploTrainBaseColorSensor;
      console.log("  > color sensor ready\n");

      duploHub.on("disconnect", () => {
        console.log("\nTrain disconnected!");
        process.exit(0);
      });

      await prompt(
        "Confirm the train is placed on the track circuit.\n" +
          "Press ENTER to start the motor and begin testing..."
      );

      // Run the test
      const success = await runTest(
        duploHub,
        motor,
        colorSensor,
        expectedPattern,
        requiredMatches,
        baseline,
        tileData.tiles
      );

      console.log("\nDisconnecting...");
      await duploHub.disconnect();
      console.log("Done!");
      process.exit(success ? 0 : 1);
    } catch (error) {
      console.error("Error during test:", error);
      try {
        await duploHub.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      process.exit(1);
    }
  });

  poweredUP.scan();
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
