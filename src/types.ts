/**
 * Statistical information about a set of values.
 */
export interface Stats {
  min: number;
  max: number;
  mean: number;
  stdDev: number;
}

/**
 * A range with minimum and maximum bounds.
 */
export interface Range {
  min: number;
  max: number;
}

/**
 * RGB color reading from a sensor.
 */
export interface RgbReading {
  red: number;
  green: number;
  blue: number;
}

/**
 * HSL color representation.
 */
export interface HslReading {
  hue: number;
  saturation: number;
  lightness: number;
}

/**
 * Channel calibration data with statistics and detection range.
 */
export interface ChannelCalibration {
  stats: Stats;
  range: Range;
}

/**
 * Baseline calibration for normal track (no tile present).
 */
export interface BaselineCalibration {
  description: string;
  timestamp: string;
  sampleCount: number;
  rgb: {
    red: ChannelCalibration;
    green: ChannelCalibration;
    blue: ChannelCalibration;
  };
  hsl?: {
    hue: ChannelCalibration;
    saturation: ChannelCalibration;
    lightness: ChannelCalibration;
  };
}

/**
 * Calibration data for a specific colored tile.
 */
export interface TileCalibration {
  colorName: string;
  timestamp: string;
  sampleCount: number;
  rgb: {
    red: ChannelCalibration;
    green: ChannelCalibration;
    blue: ChannelCalibration;
  };
  hsl?: {
    hue: ChannelCalibration;
    saturation: ChannelCalibration;
    lightness: ChannelCalibration;
  };
}

/**
 * File format for storing tile calibrations.
 */
export interface TileCalibrationFile {
  description: string;
  lastUpdated: string;
  tiles: TileCalibration[];
}

/**
 * Result of a tile detection match.
 */
export interface TileMatch {
  tile: TileCalibration;
  distance: number;
}

/**
 * Configuration options for the SampleBuffer.
 */
export interface SampleBufferOptions {
  /** Maximum number of samples to keep in the buffer. Default: 5 */
  maxSize?: number;
  /** Maximum saturation difference for readings to be considered consistent. Default: 0.3 */
  consistencyThreshold?: number;
}

/**
 * Configuration options for tile detection.
 */
export interface DetectionOptions {
  /** Maximum distance threshold for a tile match. Default: 50 */
  maxDistance?: number;
}
