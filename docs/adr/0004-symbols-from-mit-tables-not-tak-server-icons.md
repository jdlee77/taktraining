# Military symbols come from MIT-licensed tables and milsymbol, not TAK Server's icons

The Scenario Builder must offer the whole MIL-STD-2525 symbol set, including air assets such as drones, planes and helicopters. TAK Server ships about 3,300 ready-made 2525B icon images, but they are GPL-3.0, and copying them would bind this project to the GPL. Instead, the Builder takes the symbol catalogue (names and hierarchy of the 863 2525C warfighting point symbols, which cover the 2525B CoT types) from the MIT-licensed `mil-std-2525` tables. It draws each symbol with the MIT-licensed `milsymbol` library. TAK Clients never see these drawings: they receive a CoT type and draw the symbol themselves.

## Consequences

- A symbol in the Builder can look slightly different from the same CoT type in ATAK or CloudTAK, because each draws it with its own renderer.
- The Builder works out a CoT type from the symbol code (affiliation, battle dimension and function). Only 2525C's warfighting scheme maps onto CoT types, so its emergency-management, signals-intelligence and stability-operations symbols are left out: TAK Clients couldn't be sent them.
- Tactical graphics (phase lines, axes of advance) are in the tables but are left out until it is clear how TAK Clients receive them.
