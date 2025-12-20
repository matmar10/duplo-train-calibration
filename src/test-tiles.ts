import * as PoweredUP from "node-poweredup";
import * as readline from "readline";
import * as fs from "fs";
import * as path from "path";
import chroma from "chroma-js";

const MOTOR_POWER = 50; // 50% power
const TEST_TIMEOUT_MS = 180000; // 180 seconds max
const LOG_DIR = "logs";

// Logger class for file logging
class TestLogger {
  private logFile: string;
  private stream: fs.WriteStream;

  constructor() {
    // Create logs directory if it doesn't exist
    if (!fs.existsSync(LOG_DIR)) {
      fs.mkdirSync(LOG_DIR);
    }

    // Create timestamped log file
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    this.logFile = path.join(LOG_DIR, `test-${timestamp}.log`);
    this.stream = fs.createWriteStream(this.logFile, { flags: "a" });

    this.log("=== Test Log Started ===");
    this.log(`Timestamp: ${new Date().toISOString()}`);
  }

  log(message: string): void {
    const timestamp = new Date().toISOString();
    const logLine = `[${timestamp}] ${message}\n`;
    this.stream.write(logLine);
  }

  logDetection(timeStr: string, type: string, reading: { red: number; green: number; blue: number }, tileName?: string): void {
    const hsl = chroma(reading.red, reading.green, reading.blue).hsl();
    const hslStr = `H:${isNaN(hsl[0]) ? 0 : hsl[0].toFixed(1)} S:${hsl[1].toFixed(3)} L:${hsl[2].toFixed(3)}`;
    const rgbStr = `R:${reading.red} G:${reading.green} B:${reading.blue}`;

    if (type === "TILE" && tileName) {
      this.log(`[${timeStr}] ${type} "${tileName}" - ${rgbStr} | ${hslStr}`);
    } else {
      this.log(`[${timeStr}] ${type} - ${rgbStr} | ${hslStr}`);
    }
  }

  logPattern(pattern: string[]): void {
    this.log(`Current pattern: ${pattern.join(" -> ")}`);
  }

  logMatch(matchCount: number, requiredMatches: number): void {
    this.log(`*** PATTERN MATCHED! (${matchCount}/${requiredMatches}) ***`);
  }

  logResult(success: boolean, duration: string, expectedPattern: string[], requiredMatches: number, matchCount: number): void {
    this.log("=== Test Complete ===");
    this.log(`Duration: ${duration}`);
    this.log(`Expected: ${expectedPattern.join(" -> ")} x${requiredMatches}`);
    this.log(`Matches: ${matchCount}/${requiredMatches}`);
    this.log(`Result: ${success ? "SUCCESS" : "FAILED"}`);
  }

  getLogFile(): string {
    return this.logFile;
  }

  close(): void {
    this.stream.end();
  }
}

let logger: TestLogger | null = null;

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
  sampleCount: number;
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
}

interface TileCalibration {
  colorName: string;
  timestamp: string;
  sampleCount: number;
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

// Sample buffer for smoothing detection
const SAMPLE_BUFFER_SIZE = 5;
const CONSISTENCY_THRESHOLD = 0.3; // Max saturation difference for consistent readings

interface HslReading {
  hue: number;
  saturation: number;
  lightness: number;
}

class SampleBuffer {
  private samples: HslReading[] = [];
  private maxSize: number;

  constructor(maxSize: number = SAMPLE_BUFFER_SIZE) {
    this.maxSize = maxSize;
  }

  // Add a reading, but check consistency first
  // Returns true if reading was added, false if buffer was cleared and restarted
  add(reading: RgbReading): boolean {
    const hsl = chroma(reading.red, reading.green, reading.blue).hsl();
    const newSample: HslReading = {
      hue: isNaN(hsl[0]) ? 0 : hsl[0],
      saturation: hsl[1],
      lightness: hsl[2],
    };

    // Check consistency with existing samples
    if (this.samples.length > 0) {
      const currentMeanSat = this.samples.reduce((a, b) => a + b.saturation, 0) / this.samples.length;
      const satDiff = Math.abs(newSample.saturation - currentMeanSat);

      // If new reading is inconsistent (e.g., track vs tile), clear and restart
      if (satDiff > CONSISTENCY_THRESHOLD) {
        this.samples = [newSample];
        return false; // Buffer was reset
      }
    }

    this.samples.push(newSample);
    if (this.samples.length > this.maxSize) {
      this.samples.shift();
    }
    return true;
  }

  isFull(): boolean {
    return this.samples.length >= this.maxSize;
  }

  clear(): void {
    this.samples = [];
  }

  // Get mean of all samples (no outlier rejection needed since we enforce consistency)
  getMean(): HslReading | null {
    if (this.samples.length === 0) return null;

    // Calculate mean of all samples
    // For hue, we need to handle circular mean
    const meanHue = this.circularMeanHue(this.samples.map(s => s.hue));
    const meanSaturation = this.samples.reduce((a, b) => a + b.saturation, 0) / this.samples.length;
    const meanLightness = this.samples.reduce((a, b) => a + b.lightness, 0) / this.samples.length;

    return {
      hue: meanHue,
      saturation: meanSaturation,
      lightness: meanLightness,
    };
  }

  // Calculate circular mean for hue (handles wrap-around at 360°)
  private circularMeanHue(hues: number[]): number {
    if (hues.length === 0) return 0;

    // Convert to radians and compute circular mean
    const sinSum = hues.reduce((sum, h) => sum + Math.sin(h * Math.PI / 180), 0);
    const cosSum = hues.reduce((sum, h) => sum + Math.cos(h * Math.PI / 180), 0);

    let meanHue = Math.atan2(sinSum, cosSum) * 180 / Math.PI;
    if (meanHue < 0) meanHue += 360;

    return meanHue;
  }

  getSampleCount(): number {
    return this.samples.length;
  }
}

// Global sample buffer instance
let sampleBuffer: SampleBuffer | null = null;

function isBaselineTrack(hsl: HslReading, baseline: BaselineCalibration): boolean {
  // Primary filter: use saturation if baseline HSL is available
  // Gray track has low saturation; colored tiles have high saturation
  if (baseline.hsl) {
    const maxBaselineSaturation = baseline.hsl.saturation.range.max;
    // If saturation is within baseline range, it's track
    return hsl.saturation <= maxBaselineSaturation;
  }

  // Fallback - can't determine without HSL baseline
  return false;
}

// Calculate the shortest distance between two hues (accounting for circular nature of hue)
function hueDistance(h1: number, h2: number): number {
  const diff = Math.abs(h1 - h2);
  return Math.min(diff, 360 - diff);
}

// Maximum distance threshold - readings beyond this are considered "unknown"
const MAX_TILE_DISTANCE = 50;

interface TileMatch {
  tile: TileCalibration;
  distance: number;
}

function detectTile(
  hsl: HslReading,
  tiles: TileCalibration[]
): TileMatch | null {
  let bestMatch: TileCalibration | null = null;
  let bestDistance = Infinity;

  for (const tile of tiles) {
    if (!tile.hsl) {
      continue;
    }

    // Calculate distance to tile's mean HSL values
    const hueDiff = hueDistance(hsl.hue, tile.hsl.hue.stats.mean);
    const satDiff = Math.abs(hsl.saturation - tile.hsl.saturation.stats.mean);
    const lightDiff = Math.abs(hsl.lightness - tile.hsl.lightness.stats.mean);

    // Weighted distance: hue is primary discriminator
    // Saturation and lightness differences scaled to be comparable to hue (0-360 scale)
    const distance = hueDiff + (satDiff * 180) + (lightDiff * 90);

    if (distance < bestDistance) {
      bestDistance = distance;
      bestMatch = tile;
    }
  }

  // Only return match if within threshold
  if (bestMatch && bestDistance <= MAX_TILE_DISTANCE) {
    return { tile: bestMatch, distance: bestDistance };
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
  // Initialize logger
  logger = new TestLogger();
  console.log(`\nLogging to: ${logger.getLogFile()}`);

  console.log("\n=== Starting Tile Test Mode ===");
  console.log(`Expected pattern: ${expectedPattern.join(" -> ")}`);
  console.log(`Required matches: ${requiredMatches}`);
  console.log(`Timeout: ${TEST_TIMEOUT_MS / 1000} seconds`);
  console.log(`Motor power: ${MOTOR_POWER}%\n`);

  logger.log(`Expected pattern: ${expectedPattern.join(" -> ")}`);
  logger.log(`Required matches: ${requiredMatches}`);
  logger.log(`Timeout: ${TEST_TIMEOUT_MS / 1000} seconds`);
  logger.log(`Motor power: ${MOTOR_POWER}%`);
  logger.log("Available tiles: " + tiles.map(t => t.colorName).join(", "));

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

  // Initialize sample buffer for smoothing detection
  sampleBuffer = new SampleBuffer();

  return new Promise((resolve) => {
    const handler = (reading: RgbReading) => {
      const elapsed = Date.now() - startTime;
      const timeStr = formatTime(elapsed);

      // Add reading to sample buffer (checks consistency automatically)
      sampleBuffer!.add(reading);

      // Only process when buffer is full with consistent samples
      if (!sampleBuffer!.isFull()) {
        return;
      }

      // Get mean from buffer
      const hsl = sampleBuffer!.getMean();
      if (!hsl) {
        return;
      }

      // Check if it's baseline track
      if (isBaselineTrack(hsl, baseline)) {
        if (lastDetection !== "track") {
          console.log(`[${timeStr}] TRACK (H:${hsl.hue.toFixed(1)} S:${hsl.saturation.toFixed(3)} L:${hsl.lightness.toFixed(3)})`);
          logger?.log(`[${timeStr}] TRACK - H:${hsl.hue.toFixed(1)} S:${hsl.saturation.toFixed(3)} L:${hsl.lightness.toFixed(3)}`);
          lastDetection = "track";
        }
        return;
      }

      // Check if it matches a tile
      const match = detectTile(hsl, tiles);
      if (match) {
        const { tile: detectedTile, distance } = match;
        if (lastDetection !== detectedTile.colorName) {
          console.log(
            `[${timeStr}] TILE "${detectedTile.colorName}" (H:${hsl.hue.toFixed(1)} S:${hsl.saturation.toFixed(3)} L:${hsl.lightness.toFixed(3)}) [dist:${distance.toFixed(1)}]`
          );
          logger?.log(`[${timeStr}] TILE "${detectedTile.colorName}" - H:${hsl.hue.toFixed(1)} S:${hsl.saturation.toFixed(3)} L:${hsl.lightness.toFixed(3)}`);
          logger?.log(`  Distance: ${distance.toFixed(2)} to "${detectedTile.colorName}" (tile mean H:${detectedTile.hsl?.hue.stats.mean.toFixed(1)})`);
          lastDetection = detectedTile.colorName;

          // Clear buffer after detecting a tile to get fresh samples
          sampleBuffer!.clear();

          // Add to current pattern (only if different from last tile)
          if (
            currentPattern.length === 0 ||
            currentPattern[currentPattern.length - 1] !== detectedTile.colorName
          ) {
            currentPattern.push(detectedTile.colorName);
            console.log(`  Current pattern: ${currentPattern.join(" -> ")}`);
            logger?.logPattern(currentPattern);

            // Check if current pattern matches expected pattern
            if (currentPattern.length === expectedPattern.length) {
              const matches = expectedPattern.every(
                (color, i) => color.toLowerCase() === currentPattern[i].toLowerCase()
              );
              if (matches) {
                matchCount++;
                console.log(`\n  *** PATTERN MATCHED! (${matchCount}/${requiredMatches}) ***\n`);
                logger?.logMatch(matchCount, requiredMatches);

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
        // Unknown reading - saturation too high for track but doesn't match any tile
        if (lastDetection !== "unknown") {
          console.log(
            `[${timeStr}] UNKNOWN (H:${hsl.hue.toFixed(1)} S:${hsl.saturation.toFixed(3)} L:${hsl.lightness.toFixed(3)})`
          );
          logger?.log(`[${timeStr}] UNKNOWN - H:${hsl.hue.toFixed(1)} S:${hsl.saturation.toFixed(3)} L:${hsl.lightness.toFixed(3)}`);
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
      const durationStr = formatTime(elapsed);
      console.log(`\n=== Test Complete ===`);
      console.log(`Duration: ${durationStr}`);
      console.log(`Expected: ${expectedPattern.join(" -> ")} x${requiredMatches}`);
      console.log(`Matches: ${matchCount}/${requiredMatches}`);
      console.log(`Result: ${success ? "SUCCESS - All patterns matched!" : "FAILED - Not enough matches"}`);

      // Log results and close logger
      logger?.logResult(success, durationStr, expectedPattern, requiredMatches, matchCount);
      if (logger) {
        console.log(`\nLog saved to: ${logger.getLogFile()}`);
        logger.close();
      }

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
