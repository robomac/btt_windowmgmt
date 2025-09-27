# Window Management with Better Touch Tool (BTT)

The goal:  state-based cycling:

* Repeated shortcut left/right cycle original size, to left/middle/right positions, to next screen that direction same cycle.
* Repeated shortcut up/down cycle full height, middle 75%, original height.

where "shortcut" is, e.g. shift-ctrl-cmd {left|right|up|down}.

The following "Real JavaScript" action does this. Just drop it in as a named trigger and create keyboard shortcuts calling it. It uses the direction-key found in the keyboard shortcut for direction.
