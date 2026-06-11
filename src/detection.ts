import chroma from "chroma-js";
import type {
  Stats,
  Range,
  RgbReading,
  HslReading,
  BaselineCalibration,
  TileCalibration,
  TileMatch,
  SampleBufferOptions,
  DetectionOptions,
} from "./types.js";

// Default configuration values
const DEFAULT_SAMPLE_BUFFER_SIZE = 5;
const DEFAULT_CONSISTENCY_THRESHOLD = 0.3;
const DEFAULT_MAX_TILE_DISTANCE = 50;

/**
 * Calculate statistics (min, max, mean, standard deviation) for a set of values.
 */
export function calculateStats(values: number[]): Stats {
  if (values.length === 0) {
    return { min: 0, max: 0, mean: 0, stdDev: 0 };
  }

  const min = Math.min(...values);
  const max = Math.max(...values);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance =
    values.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) /
    values.length;
  const stdDev = Math.sqrt(variance);

  return { min, max, mean, stdDev };
}

/**
 * Calculate a detection range from statistics using standard deviation multiplier.
 * The range is bounded by the observed min/max values.
 */
export function calculateRange(stats: Stats, stdDevMultiplier = 2): Range {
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

/**
 * Check if a value is within a given range (inclusive).
 */
export function isInRange(value: number, range: Range): boolean {
  return value >= range.min && value <= range.max;
}

/**
 * Convert an RGB reading to HSL color space.
 */
export function rgbToHsl(rgb: RgbReading): HslReading {
  const hsl = chroma(rgb.red, rgb.green, rgb.blue).hsl();
  return {
    hue: isNaN(hsl[0]) ? 0 : hsl[0],
    saturation: hsl[1],
    lightness: hsl[2],
  };
}

/**
 * Calculate the shortest distance between two hues (accounting for circular nature).
 * Returns a value between 0 and 180.
 */
export function hueDistance(h1: number, h2: number): number {
  const diff = Math.abs(h1 - h2);
  return Math.min(diff, 360 - diff);
}

/**
 * Calculate circular mean for a set of hue values (handles wrap-around at 360°).
 */
export function circularMeanHue(hues: number[]): number {
  if (hues.length === 0) return 0;

  const sinSum = hues.reduce((sum, h) => sum + Math.sin((h * Math.PI) / 180), 0);
  const cosSum = hues.reduce((sum, h) => sum + Math.cos((h * Math.PI) / 180), 0);

  let meanHue = (Math.atan2(sinSum, cosSum) * 180) / Math.PI;
  if (meanHue < 0) meanHue += 360;

  return meanHue;
}

/**
 * Check if an HSL reading matches the baseline track (not a colored tile).
 * Uses saturation as the primary discriminator - gray track has low saturation.
 */
export function isBaselineTrack(
  hsl: HslReading,
  baseline: BaselineCalibration
): boolean {
  if (baseline.hsl) {
    const maxBaselineSaturation = baseline.hsl.saturation.range.max;
    return hsl.saturation <= maxBaselineSaturation;
  }
  return false;
}

/**
 * Check if an RGB reading is within the baseline range.
 * Uses saturation-based filtering if HSL data is available.
 */
export function isInBaselineRange(
  reading: RgbReading,
  baseline: BaselineCalibration
): boolean {
  const hsl = rgbToHsl(reading);

  if (baseline.hsl) {
    const maxBaselineSaturation = baseline.hsl.saturation.range.max;
    return hsl.saturation <= maxBaselineSaturation;
  }

  // Fallback to RGB range check
  return (
    reading.red >= baseline.rgb.red.range.min &&
    reading.red <= baseline.rgb.red.range.max &&
    reading.green >= baseline.rgb.green.range.min &&
    reading.green <= baseline.rgb.green.range.max &&
    reading.blue >= baseline.rgb.blue.range.min &&
    reading.blue <= baseline.rgb.blue.range.max
  );
}

/**
 * Detect which tile (if any) matches the given HSL reading.
 * Uses weighted distance in HSL color space with hue as primary discriminator.
 */
export function detectTile(
  hsl: HslReading,
  tiles: TileCalibration[],
  options: DetectionOptions = {}
): TileMatch | null {
  const maxDistance = options.maxDistance ?? DEFAULT_MAX_TILE_DISTANCE;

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
    // Saturation and lightness scaled to be comparable to hue (0-360 scale)
    const distance = hueDiff + satDiff * 180 + lightDiff * 90;

    if (distance < bestDistance) {
      bestDistance = distance;
      bestMatch = tile;
    }
  }

  if (bestMatch && bestDistance <= maxDistance) {
    return { tile: bestMatch, distance: bestDistance };
  }

  return null;
}

/**
 * Buffer for smoothing color detection with consistency checking.
 * Helps reduce noise in color sensor readings.
 */
export class SampleBuffer {
  private samples: HslReading[] = [];
  private maxSize: number;
  private consistencyThreshold: number;

  constructor(options: SampleBufferOptions = {}) {
    this.maxSize = options.maxSize ?? DEFAULT_SAMPLE_BUFFER_SIZE;
    this.consistencyThreshold =
      options.consistencyThreshold ?? DEFAULT_CONSISTENCY_THRESHOLD;
  }

  /**
   * Add an RGB reading to the buffer.
   * Automatically converts to HSL and checks consistency.
   * If the new reading is inconsistent with existing samples (e.g., switching
   * between track and tile), the buffer is cleared and restarted.
   * @returns true if reading was added, false if buffer was reset
   */
  add(reading: RgbReading): boolean {
    const newSample = rgbToHsl(reading);

    if (this.samples.length > 0) {
      const currentMeanSat =
        this.samples.reduce((a, b) => a + b.saturation, 0) / this.samples.length;
      const satDiff = Math.abs(newSample.saturation - currentMeanSat);

      if (satDiff > this.consistencyThreshold) {
        this.samples = [newSample];
        return false;
      }
    }

    this.samples.push(newSample);
    if (this.samples.length > this.maxSize) {
      this.samples.shift();
    }
    return true;
  }

  /**
   * Add an HSL reading directly to the buffer.
   * @returns true if reading was added, false if buffer was reset
   */
  addHsl(reading: HslReading): boolean {
    if (this.samples.length > 0) {
      const currentMeanSat =
        this.samples.reduce((a, b) => a + b.saturation, 0) / this.samples.length;
      const satDiff = Math.abs(reading.saturation - currentMeanSat);

      if (satDiff > this.consistencyThreshold) {
        this.samples = [reading];
        return false;
      }
    }

    this.samples.push(reading);
    if (this.samples.length > this.maxSize) {
      this.samples.shift();
    }
    return true;
  }

  /**
   * Check if the buffer has reached its maximum size.
   */
  isFull(): boolean {
    return this.samples.length >= this.maxSize;
  }

  /**
   * Clear all samples from the buffer.
   */
  clear(): void {
    this.samples = [];
  }

  /**
   * Get the mean HSL values from all samples.
   * Uses circular mean for hue to handle wrap-around at 360°.
   */
  getMean(): HslReading | null {
    if (this.samples.length === 0) return null;

    const meanHue = circularMeanHue(this.samples.map((s) => s.hue));
    const meanSaturation =
      this.samples.reduce((a, b) => a + b.saturation, 0) / this.samples.length;
    const meanLightness =
      this.samples.reduce((a, b) => a + b.lightness, 0) / this.samples.length;

    return {
      hue: meanHue,
      saturation: meanSaturation,
      lightness: meanLightness,
    };
  }

  /**
   * Get the current number of samples in the buffer.
   */
  getSampleCount(): number {
    return this.samples.length;
  }
}

/**
 * Create a tile detector function with pre-configured baseline and tile calibrations.
 * This is a higher-order function that returns a detector for use in real-time detection.
 */
export function createTileDetector(
  baseline: BaselineCalibration,
  tiles: TileCalibration[],
  options: DetectionOptions & SampleBufferOptions = {}
) {
  const buffer = new SampleBuffer(options);

  return {
    /**
     * Process an RGB reading and return detection result.
     * Returns null while buffer is filling up.
     */
    detect(
      reading: RgbReading
    ): { type: "track" } | { type: "tile"; match: TileMatch } | { type: "unknown" } | null {
      buffer.add(reading);

      if (!buffer.isFull()) {
        return null;
      }

      const hsl = buffer.getMean();
      if (!hsl) {
        return null;
      }

      if (isBaselineTrack(hsl, baseline)) {
        return { type: "track" };
      }

      const match = detectTile(hsl, tiles, options);
      if (match) {
        buffer.clear();
        return { type: "tile", match };
      }

      return { type: "unknown" };
    },

    /**
     * Reset the sample buffer.
     */
    reset(): void {
      buffer.clear();
    },

    /**
     * Get direct access to the sample buffer.
     */
    getBuffer(): SampleBuffer {
      return buffer;
    },
  };
}
