# Military symbols come from MIT-licensed tables and milsymbol, not TAK Server's icons

The Scenario Builder must offer the whole MIL-STD-2525 symbol set, including air assets such as drones, planes and helicopters. TAK Server ships about 3,300 ready-made 2525B icon images, but they are GPL-3.0, and copying them would bind this project to the GPL. Instead, the Builder takes the symbol catalogue (names and hierarchy of the 863 2525C warfighting point symbols, which cover the 2525B CoT types) from the MIT-licensed `mil-std-2525` tables. It draws each symbol with the MIT-licensed `milsymbol` library. TAK Clients never see these drawings: they receive a CoT type and draw the symbol themselves.

## Consequences

- A symbol in the Builder can look slightly different from the same CoT type in ATAK or CloudTAK, because each draws it with its own renderer.
- The Builder works out a CoT type from the symbol code (affiliation, battle dimension and function). Only 2525C's warfighting scheme maps onto CoT types, so its emergency-management, signals-intelligence and stability-operations symbols are left out: TAK Clients couldn't be sent them.
- Tactical graphics (phase lines, axes of advance) are in the tables but are left out until it is clear how TAK Clients receive them.

## Public safety

The picker's Public safety groups (src/builder/public-safety.ts) list warfighting symbols under everyday names, such as "Police unit" for Civilian Law Enforcement. The 2525C Emergency Management scheme (fire apparatus, EOC, triage, incidents, federal agencies) is still left out: CoT types encode only the warfighting scheme, so TAK Clients wouldn't draw those symbols. Fire resources and incident places come from the project's own iconset instead (ADR-0005).
