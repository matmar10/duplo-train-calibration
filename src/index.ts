/**
 * Duplo Tile Detection Library
 *
 * A color detection library for LEGO Duplo track tiles.
 * Provides algorithms for detecting colored tiles based on HSL color space analysis.
 *
 * @example
 * ```typescript
 * import {
 *   createTileDetector,
 *   BaselineCalibration,
 *   TileCalibration,
 * } from "duplo-tile-calibration";
 *
 * // Load your calibration data
 * const baseline: BaselineCalibration = loadBaseline();
 * const tiles: TileCalibration[] = loadTiles();
 *
 * // Create a detector
 * const detector = createTileDetector(baseline, tiles);
 *
 * // Process color readings
 * const result = detector.detect({ red: 255, green: 100, blue: 50 });
 * if (result?.type === "tile") {
 *   console.log(`Detected tile: ${result.match.tile.colorName}`);
 * }
 * ```
 */

// Export all types
export type {
  Stats,
  Range,
  RgbReading,
  HslReading,
  ChannelCalibration,
  BaselineCalibration,
  TileCalibration,
  TileCalibrationFile,
  TileMatch,
  SampleBufferOptions,
  DetectionOptions,
} from "./types.js";

// Export detection functions and classes
export {
  // Statistics
  calculateStats,
  calculateRange,
  isInRange,

  // Color conversion
  rgbToHsl,

  // Hue utilities
  hueDistance,
  circularMeanHue,

  // Detection functions
  isBaselineTrack,
  isInBaselineRange,
  detectTile,

  // Sample buffer class
  SampleBuffer,

  // Factory function
  createTileDetector,
} from "./detection.js";
