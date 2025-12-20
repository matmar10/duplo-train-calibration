# LEGO Duplo Tile Calibration to Detect Duplo Track Tiles

Utility scripts to create configuration for detecting different duplo tiles. 

LEGO Duplo trains come with various "tiles". Each tile has a specific color. These tiles are meant to trigger events that cause the train to perform an action, such as play a sound, stop, pause, etc.

In order to achieve this behavior, first we need to determine the appropriate color values that indicate a given tile.

## Calibration Mode

The objective of this mode is to determine a range of rgb color, reflectivity, and intensity 
that indicate normal "track" without a tile present.

In this mode:

1. Prompt the user to place the train on a circular track with no colored tiles
2. Run the train at 30% power
3. Sample the color sensors values in the different modes, 60 seconds each:
  1. rgb
  2. reflect
  3. intensity
4. Process these raw values to determine an appropriate "range" that indicates normal track


## Tile Detection Mode

The objective of this mode is to determine a range of rgb color, reflectivity, and intensity 
that indicate a specific "tile" is present. 

1. Prompt the user to place the train on the circular track with ONE colored tile
2. Ask the user to enter the color name
3. Sample the color sensors values in the different modes, 20 seconds each:
  1. rgb
  2. reflect
  3. intensity
4. Process these raw values to determine an appropriate "range" that indicates the specific "tile" is present
5. When finished (60 seconds), prompt the user for a new color or to quit

## Tile Test Mode

The objective of this mode is to detect the caliboration and detect a preset 
list of tiles (in a specific order).

The train will run around a circular track with several color tiles.

1. Prompt the user to enter the colors, e.g. "red, blue, green"
2. Prompt user to place train on track
3. Start motor at 50% 
4. Log when tiles vs. track are detected
5. Run until either the user input pattern e.g. "red, blue, green" is detected or until 180 seconds has elapsed (whichever is first)


