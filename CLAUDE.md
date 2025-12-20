# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a LEGO Duplo tile calibration tool for detecting colored track tiles using the `node-poweredup` library. The tool samples color sensor values from LEGO Duplo trains to determine appropriate color ranges for tile detection.

## Commands

```bash
npm install            # Install dependencies
npm run build          # Compile TypeScript to dist/
npm run calibrate:track  # Calibration mode - baseline track values
npm run calibrate:tiles  # Tile calibration mode - specific tile values
npm run test-tiles       # Test mode - detect tiles using calibration
```

## Project Structure

```
src/                   # TypeScript source files
  calibrate-track.ts   # Calibration mode - samples baseline track values
  calibrate-tiles.ts   # Tile calibration mode - samples specific colored tiles
  test-tiles.ts        # Test mode - detects tiles using calibration data
dist/                  # Compiled JavaScript output
```

## Key Dependencies

- **node-poweredup**: Library for communicating with LEGO Powered Up hubs (including Duplo trains) via Bluetooth

## node-poweredup Usage Patterns

```typescript
import * as PoweredUP from "node-poweredup";

const poweredUP = new PoweredUP.PoweredUP();
poweredUP.on("discover", async (hub) => {
  if (hub.type === PoweredUP.Consts.HubType.DUPLO_TRAIN_BASE) {
    await hub.connect();
    const motor = await hub.waitForDeviceAtPort("MOTOR");
    const colorSensor = await hub.waitForDeviceAtPort("COLOR");

    // Motor control
    await motor.setPower(30);  // -100 to 100
    await motor.stop();

    // Color sensor events: "rgb", "reflect", "intensity"
    colorSensor.on("rgb", (data) => { /* { red, green, blue } */ });
  }
});
poweredUP.scan();
```

## Architecture

The tool operates in three modes:

### Calibration Mode (`npm run calibrate:track`)
Determines baseline color values for normal track (no tile present):
1. Run train on circular track without colored tiles at 50% power
2. Sample color sensor values (rgb, reflect, intensity)
3. Calculate acceptable range for "normal track" using mean +/- 2 standard deviations
4. Save results to `calibration-baseline.json`

### Tile Calibration Mode (`npm run calibrate:tiles`)
Determines color values for specific colored tiles:
1. Prompt user for tile color name
2. Run train on circular track with ONE colored tile at 50% power
3. Sample color sensor values (rgb, reflect, intensity)
4. Calculate range indicating that specific tile is present
5. Save results to `calibration-tiles.json`
6. Loop: prompt for next tile color or quit

### Test Mode (`npm run test-tiles`)
Tests calibration by detecting a sequence of tiles:
1. Prompt user for expected tile pattern (e.g., "red, blue, green")
2. Run train at 50% power on track with tiles
3. Use calibration data to detect tiles vs. track in real-time
4. Log detections with timestamps
5. Exit when pattern is matched or 180 second timeout

All modes use a motor keep-alive interval (500ms) to maintain motor state.
